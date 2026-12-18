import { discover } from './portal-api.js';
import { describeError } from '../../../packages/shared/src/errors.js';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { writeFile, stat, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Socket } from 'node:net';
import {
  Catalog,
  LIBRARY_VERSION,
  type CatalogQuery,
} from '../../../packages/catalog/src/index.js';
import { inspectMedia } from '../../../packages/streaming/src/media.js';
import { checkEncoding } from '../../../packages/streaming/src/encoder-check.js';
import { StreamEngine } from '../../../packages/streaming/src/engine.js';
import { LegacyHls } from '../../../packages/streaming/src/legacy-hls.js';
import { redact } from '../../../packages/streaming/src/process.js';
import type {
  AppStatus,
  MediaInfo,
  Settings,
  NetworkOption,
  ViewerLink,
  PlaybackControl,
  StreamState,
} from '../../../packages/shared/src/index.js';
import { EMIT_HEIGHTS } from '../../../packages/shared/src/index.js';
import {
  BUFFER_MODES,
  bufferSetting,
  serverPlan,
} from '../../../packages/shared/src/playback-buffer.js';
import {
  selectedNetworks,
  peerInNetwork,
  networkSubnet,
  loopbackNetworks,
  managementNetwork,
} from './network.js';
import {
  ROOT,
  DATA,
  RUNTIME,
  HLS,
  WEB,
  DB,
  ADMIN_PORT,
  VIEWER_PORT,
  TEST_MODE,
  networks,
  loadSettings,
  AUTO_EXIT,
  PANEL_GRACE_MS,
} from './config.js';
import { FirewallBridge } from './firewall.js';
import { launchFirewallHelper } from './firewall-launcher.js';
import { Coordinator } from './coordinator.js';
import { body, json, security, sendFile } from './http.js';
import { televisionViewer } from './viewer-profile.js';
import { PanelLifecycle } from './panel-lifecycle.js';
import { PlaylistStore, MAX_PLAYLIST_BYTES } from './playlist-store.js';
import { CatchupService } from './catchup.js';
import { AssistantService } from './assistant/service.js';
import { Updater, runningVersion } from './updater.js';
import { CastGroup, CastService, castBaseUrl } from './cast/service.js';
import { CastClient } from './cast/client.js';
import { castAccess } from './cast/http.js';
import { castMasterPlaylist, castMediaPlaylist } from './cast/playlist.js';
import { findTelevisions } from './cast/discovery.js';
import { FireTvClient } from './cast/firetv.js';
import { loadAdbKey } from './cast/adb.js';

const session = process.env.LOCALCAST_SESSION_ID || randomUUID();
const catalog = new Catalog(DB);
const catchup = new CatchupService((hideAdult) => catalog.liveSources(hideAdult));
const playlistStore = new PlaylistStore(ROOT, resolve(DATA, 'playlists'));
const panels = new PanelLifecycle(() => void shutdown(), PANEL_GRACE_MS);
const token = randomBytes(32).toString('hex');
const startupCancellation = new AbortController();
let initialization: Promise<void> | null = null;
const engine = new StreamEngine(ROOT, HLS);
const localHls = resolve(RUNTIME, 'local-hls');
const localEngine = new StreamEngine(ROOT, localHls, true);
const legacyHls = new LegacyHls(
  ROOT,
  resolve(RUNTIME, 'tv-hls'),
  `http://127.0.0.1:${ADMIN_PORT}`,
  () => engine.state,
  RUNTIME,
  () => serverPlan(settings.bufferMode).legacyPieces,
);
engine.on('before-stop', () => legacyHls.stop());
const firewall = new FirewallBridge(session, TEST_MODE, (signal) =>
  launchFirewallHelper(ROOT, session, signal, dirname(DATA), ADMIN_PORT),
);
let settings = loadSettings();
const assistant = new AssistantService(catalog, DATA, () => settings.hideAdult);
const assistantReady = assistant.initialize();
// Only an installed build looks for updates, and only once, when it starts.
const updater = new Updater({
  current: runningVersion(ROOT),
  enabled:
    !TEST_MODE && Boolean(process.env.LOCALCAST_BUILD_ID) && process.env.LOCALCAST_UPDATE !== '0',
  folder: resolve(RUNTIME, 'updates'),
  busy: () =>
    ![engine.state.phase, localEngine.state.phase].every((phase) =>
      ['idle', 'error'].includes(phase),
    ) || casts.states.some((cast) => !['idle', 'error'].includes(cast.phase)),
  shutdown: () => void shutdown(),
});
let media: MediaInfo = {
  available: false,
  ffmpeg: false,
  ffprobe: false,
  encoders: [],
  cpu: '',
  cores: 0,
};
const viewerServers = new Map<string, Server>();
const managementServers = new Map<string, Server>();
const managementSockets = new Set<Socket>();
const viewerSockets = new Set<Socket>();
const adminSockets = new Set<Socket>();
const events = new Set<ServerResponse>();
const viewerEvents = new Set<ServerResponse>();
const viewerDiagnostics = new Map<string, Record<string, string | number | boolean>>();
let importing = false,
  uploading = false,
  importError: string | null = null,
  worker: Worker | null = null,
  shuttingDown = false;
let viewerUrl: string | null = null;
let viewerUrls: ViewerLink[] = [];
let browserCleanup: { id: string; done: boolean } | null = null;
let encoderCheck: Promise<unknown> | null = null;

/** The margins every player uses, from the one setting; the cap depends on how many are watching. */
function withBuffer(state: StreamState, devices = viewerEvents.size): StreamState {
  return { ...state, buffer: bufferSetting(settings.bufferMode, devices) };
}
function publicStatus() {
  return { stream: withBuffer(engine.state), viewers: viewerEvents.size };
}
function status(): AppStatus {
  return {
    stream: withBuffer(engine.state),
    // Ver yo plays on this computer's own panel: one device, whoever else is watching a broadcast.
    local: withBuffer(localEngine.state, 1),
    firewall: firewall.state,
    viewers: viewerEvents.size,
    viewerUrl,
    viewerUrls,
    casts: casts.states,
    importing: importing || uploading,
    importError,
    testMode: TEST_MODE,
  };
}
function broadcast() {
  const admin = `data: ${JSON.stringify(status())}\n\n`;
  const viewers = `data: ${JSON.stringify(publicStatus())}\n\n`;
  for (const res of events) res.write(admin);
  for (const res of viewerEvents) res.write(viewers);
}
function sse(
  req: IncomingMessage,
  res: ServerResponse,
  audience: Set<ServerResponse>,
  initial: unknown,
) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.write(`data: ${JSON.stringify(initial)}\n\n`);
  audience.add(res);
  const detach = AUTO_EXIT && audience === events ? panels.connect() : () => {};
  res.on('close', () => {
    detach();
    audience.delete(res);
    broadcast();
  });
  broadcast();
}
async function serveWeb(req: IncomingMessage, res: ServerResponse, path: string) {
  if (path === '/limpiar-datos') {
    const id = new URL(req.url ?? '/', 'http://localcast.invalid').searchParams.get('request');
    if (!browserCleanup || id !== browserCleanup.id) {
      json(res, { error: 'No hay una desinstalación preparada.' }, 403);
      return;
    }
    await sendFile(res, WEB, 'uninstall-cleanup.html');
  } else if (path === '/' || path === '/ver') {
    if (!existsSync(resolve(WEB, 'index.html'))) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('La interfaz todavía no está compilada. Ejecuta Preparar.cmd.');
      return;
    }
    const tv =
      path === '/ver' &&
      televisionViewer(
        req.headers['user-agent'] ?? '',
        new URL(req.url ?? '/', 'http://localcast.invalid').searchParams,
      );
    res.setHeader('Vary', 'User-Agent');
    await sendFile(res, WEB, tv ? 'viewer/index.html' : 'index.html');
  } else if (/^\/viewer\/(viewer\.js|viewer\.css|hls(?:\.legacy)?\.min\.js)$/.test(path)) {
    await sendFile(res, WEB, path.slice(1));
  } else if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(path))
    await sendFile(res, WEB, path.slice(1), path !== '/assets/uninstall-cleanup.js');
  else json(res, { error: 'Recurso no encontrado.' }, 404);
}
async function viewerHandler(req: IncomingMessage, res: ServerResponse) {
  security(res);
  try {
    const url = new URL(req.url ?? '/', 'http://localcast.invalid');
    if (url.pathname === '/') {
      res.writeHead(302, { Location: '/ver' });
      res.end();
      return;
    }
    const access = castAccess((peer) => casts.allows(peer), req, res, url.pathname);
    if (access === 'handled') return;
    if (req.method !== 'GET' && access !== 'cast') {
      json(res, { error: 'Método no permitido.' }, 405);
      return;
    }
    const legacy = /^\/tv\/([0-9a-f-]{36})\/a(-?\d+)\/(index\.m3u8|segment_\d+\.ts)$/.exec(
      url.pathname,
    );
    if (legacy) {
      const [, generation, audio, file] = legacy;
      if (file === 'index.m3u8') {
        const playlist = await legacyHls.playlist(generation, Number(audio));
        res.writeHead(200, {
          'Content-Type': 'application/x-mpegurl',
          'Cache-Control': 'no-store',
        });
        res.end(playlist);
      } else {
        const output = await legacyHls.ensure(generation, Number(audio));
        await sendFile(res, output, file, false, true);
      }
    } else if (url.pathname === '/view-api/playback') {
      const q = url.searchParams;
      if (
        !/^[a-z0-9]{12}$/.test(q.get('id') ?? '') ||
        q.get('generation') !== engine.state.generation
      )
        throw new Error('Diagnóstico no válido.');
      const metric = (key: string) => {
        const number = Number(q.get(key));
        return Number.isFinite(number) ? Math.max(0, Math.min(100000000, number)) : 0;
      };
      const id = q.get('id')!;
      if (!viewerDiagnostics.has(id) && viewerDiagnostics.size >= 16)
        viewerDiagnostics.delete(viewerDiagnostics.keys().next().value!);
      viewerDiagnostics.set(id, {
        receivedAt: Date.now(),
        userAgent: (req.headers['user-agent'] ?? '').slice(0, 240),
        generation: engine.state.generation!,
        mode: q.get('mode') === 'native' ? 'native' : 'hls',
        time: metric('time'),
        ready: metric('ready'),
        seeking: q.get('seeking') === '1',
        bufferEnd: metric('bufferEnd'),
        frames: metric('frames'),
        seeks: metric('seeks'),
        waiting: metric('waiting'),
        error: (q.get('error') ?? '').slice(0, 180),
      });
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
    } else if (url.pathname === '/view-api/status') json(res, publicStatus());
    else if (url.pathname === '/view-api/events') sse(req, res, viewerEvents, publicStatus());
    else if (
      /^\/live\/[0-9a-f-]{36}\/(master\.m3u8|cast\.m3u8|(?:\d+p|audio\d+|sub\d+)\/[a-zA-Z0-9_-]+\.(?:m3u8|ts|vtt))$/.test(
        url.pathname,
      )
    ) {
      const generation = url.pathname.split('/')[2];
      if (generation !== engine.state.generation) {
        json(res, { error: 'La emisión ha cambiado.' }, 410);
        return;
      }
      const name = url.pathname.split('/').slice(3).join('/');
      if (name === 'cast.m3u8' && access !== 'cast') {
        json(res, { error: 'Recurso no encontrado.' }, 404);
        return;
      }
      if (url.pathname.endsWith('.m3u8')) {
        const text =
          name === 'cast.m3u8'
            ? castMasterPlaylist(await engine.playlist('master.m3u8'), {
                maxHeight: casts.maxHeight(req.socket.remoteAddress),
                audio: engine.state.playback?.audio ?? null,
              })
            : access === 'cast'
              ? castMediaPlaylist(await engine.ownPaceList(name))
              : await engine.playlist(name);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-store',
        });
        res.end(text);
      } else if (name.endsWith('.vtt')) {
        const text = await engine.subtitleSegment(name);
        res.writeHead(200, {
          'Content-Type': 'text/vtt; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(text);
      } else await sendFile(res, HLS, url.pathname.slice('/live/'.length), false, true);
    } else if (url.pathname.startsWith('/api/'))
      json(res, { error: 'Administración no disponible en esta interfaz.' }, 404);
    else await serveWeb(req, res, url.pathname === '/' ? '/ver' : url.pathname);
  } catch {
    if (!res.headersSent) json(res, { error: 'Petición no válida.' }, 400);
    else res.destroy();
  }
}
async function openViewers() {
  if (viewerServers.size) return;
  const selected: NetworkOption[] = TEST_MODE
    ? loopbackNetworks(process.env.LOCALCAST_TEST_INTERFACES)
    : selectedNetworks(settings.networkAddress, networks());
  if (
    !TEST_MODE &&
    (!firewall.state.enabled ||
      !firewall.state.verified ||
      selected.some(
        (n) =>
          !firewall.state.networks?.some(
            (scope) => scope.address === n.address && scope.subnet === networkSubnet(n),
          ),
      ))
  )
    throw new Error(
      'El auxiliar no ha confirmado las interfaces seleccionadas. Cierra y vuelve a abrir Localcast para cargar la actualización.',
    );
  try {
    for (const network of selected) {
      if (!TEST_MODE && settings.managementLan !== false && managementNetwork(network)) {
        const management = createServer((req, res) => {
          void adminHandler(req, res);
        });
        management.headersTimeout = 10000;
        management.requestTimeout = 15000;
        management.on('connection', (socket) => {
          if (!peerInNetwork(socket.remoteAddress, network)) {
            socket.destroy();
            return;
          }
          managementSockets.add(socket);
          socket.on('close', () => managementSockets.delete(socket));
        });
        await new Promise<void>((ready, reject) => {
          management.once('error', reject);
          management.listen(ADMIN_PORT, network.address, () => {
            management.off('error', reject);
            ready();
          });
        });
        management.on(
          'error',
          () => void coordinator.stop('Se perdió la interfaz de gestión. Reinicia la emisión.'),
        );
        managementServers.set(network.address, management);
      }
      const server = createServer((req, res) => {
        void viewerHandler(req, res);
      });
      server.headersTimeout = 10000;
      server.requestTimeout = 15000;
      server.maxConnections = 100;
      server.on('connection', (socket) => {
        // A pre-existing broad Node firewall rule must not bypass the selected networks.
        if (!peerInNetwork(socket.remoteAddress, network)) {
          socket.destroy();
          return;
        }
        viewerSockets.add(socket);
        socket.on('close', () => viewerSockets.delete(socket));
      });
      await new Promise<void>((ready, reject) => {
        server.once('error', reject);
        server.listen(VIEWER_PORT, network.address, () => {
          server.off('error', reject);
          ready();
        });
      });
      server.on('error', () => {
        void coordinator.stop('Se perdió una interfaz de espectadores. Reinicia la emisión.');
      });
      viewerServers.set(network.address, server);
    }
    viewerUrls = selected.map((n) => ({
      name: n.name,
      address: n.address,
      url: `http://${n.address}:${VIEWER_PORT}/ver`,
    }));
    viewerUrl = viewerUrls[0]?.url ?? null;
  } catch (error) {
    await closeViewers();
    throw new Error(
      `No se pudieron abrir los puertos de emisión y gestión en las interfaces elegidas. Comprueba que los puertos ${ADMIN_PORT} y ${VIEWER_PORT} estén libres y que la red esté activa. ${error instanceof Error && 'code' in error ? String(error.code) : ''}`,
    );
  }
}
async function closeViewers() {
  for (const socket of managementSockets) socket.destroy();
  managementSockets.clear();
  const management = [...managementServers.values()];
  managementServers.clear();
  await Promise.all(
    management.map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
  viewerUrl = null;
  viewerUrls = [];
  for (const res of viewerEvents) res.end();
  viewerEvents.clear();
  for (const socket of viewerSockets) socket.destroy();
  viewerSockets.clear();
  const servers = [...viewerServers.values()];
  viewerServers.clear();
  await Promise.all(
    servers.map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
}
const coordinator = new Coordinator(
  engine,
  firewall,
  () => settings,
  openViewers,
  closeViewers,
  TEST_MODE,
);
const casts = new CastGroup(
  () =>
    new CastService(
      () => ({
        active: coordinator.active,
        phase: engine.state.phase,
        generation: engine.state.generation,
        audio: engine.state.playback?.audio ?? null,
        title: engine.state.channel?.name ?? 'Localcast',
        height: engine.state.variants[0]?.height,
        baseUrl: (address) =>
          castBaseUrl(
            address,
            (TEST_MODE
              ? loopbackNetworks(process.env.LOCALCAST_TEST_INTERFACES)
              : networks()
            ).filter((network) => viewerServers.has(network.address)),
            VIEWER_PORT,
          ),
      }),
      async (address, device) =>
        device.kind === 'firetv'
          ? new FireTvClient(address, loadAdbKey(resolve(DATA, 'adb-key.pem')))
          : CastClient.connect(address),
    ),
);
casts.on('state', broadcast);
coordinator.on('state', () => {
  casts.sync();
  broadcast();
});
const localCoordinator = new Coordinator(
  localEngine,
  firewall,
  () => settings,
  async () => {},
  async () => {},
  TEST_MODE,
  true,
);
localCoordinator.on('state', broadcast);

async function listPlaylists() {
  return playlistStore.list();
}
async function importCatalog(name: string) {
  if (importing) throw new Error('Ya hay una importación en curso.');
  const path = playlistStore.path(name);
  await stat(path);
  importing = true;
  importError = null;
  broadcast();
  const compiled = new URL('./import-worker.js', import.meta.url);
  const location = existsSync(compiled) ? compiled : new URL('./import-worker.ts', import.meta.url);
  worker = new Worker(location, { workerData: { db: DB, playlist: path } });
  worker.on('message', (message: { ok: boolean; error?: string }) => {
    if (!message.ok) importError = message.error ?? 'No se pudo importar el catálogo.';
  });
  worker.once('error', () => {
    importError = 'El importador no pudo terminar. Se conserva el catálogo anterior.';
  });
  worker.once('exit', (code) => {
    catchup.clear();
    assistant.invalidate();
    if (code && !importError) importError = 'La importación terminó inesperadamente.';
    importing = false;
    worker = null;
    broadcast();
    if (!importError) void maintainGuide();
  });
}
async function initializeCatalog() {
  uploading = true;
  broadcast();
  try {
    const playlists = await listPlaylists();
    const previous = catalog.stats();
    const needsImport = !previous.total || catalog.getMeta('libraryVersion') !== LIBRARY_VERSION;
    const filename = playlists.includes(previous.source ?? '')
      ? previous.source!
      : needsImport
        ? playlists[0]
        : undefined;
    if (!filename) return;

    let refreshed = false;
    let refreshError = '';
    try {
      if ((await playlistStore.source(filename)) !== null) {
        await playlistStore.refresh(filename, startupCancellation.signal);
        refreshed = true;
      }
    } catch (error) {
      refreshError = describeError(error);
    }
    if (shuttingDown) return;
    const file = await stat(playlistStore.path(filename));
    if (
      refreshed ||
      needsImport ||
      catalog.getMeta('fingerprint') !== `${file.size}:${file.mtimeMs}`
    )
      await importCatalog(filename);
    if (refreshError)
      importError = `No se pudo actualizar la lista al iniciar. ${refreshError} Puedes usar el catálogo guardado y reintentar en Actualizar catálogo.`;
  } catch {
    if (!shuttingDown)
      importError = 'No se pudo preparar la lista al iniciar. Se conserva el catálogo guardado.';
  } finally {
    uploading = false;
    broadcast();
    void maintainGuide();
  }
}
async function maintainGuide() {
  if (TEST_MODE || shuttingDown || importing || uploading) return;
  try {
    await assistantReady;
    await assistant.maintainGuide(startupCancellation.signal);
  } catch {
    /* Preserve cached guide on provider errors. */
  }
}
function authorized(req: IncomingMessage) {
  const host = req.headers.host;
  const allowed = [`127.0.0.1:${ADMIN_PORT}`, `localhost:${ADMIN_PORT}`];
  const network = networks().find(
    (n) => n.address === req.socket.localAddress && managementNetwork(n),
  );
  if (
    !TEST_MODE &&
    settings.managementLan !== false &&
    network &&
    managementServers.has(network.address) &&
    peerInNetwork(req.socket.remoteAddress, network)
  )
    allowed.push(`${network.address}:${ADMIN_PORT}`);
  if (!host || !allowed.includes(host)) return false;
  const origin = req.headers.origin;
  if (origin && !allowed.map((host) => `http://${host}`).includes(origin)) return false;
  if (req.method === 'GET') return true;
  const provided = req.headers['x-localcast-token'];
  return (
    typeof provided === 'string' &&
    provided.length === token.length &&
    timingSafeEqual(Buffer.from(provided), Buffer.from(token))
  );
}
function validateSettings(value: Record<string, unknown>): Settings {
  const current: Settings = {
    managementLan: value.managementLan as boolean,
    hideAdult: value.hideAdult as boolean,
    networkAddress: String(value.networkAddress ?? ''),
    encoder: value.encoder as Settings['encoder'],
    maxHeight: Number(value.maxHeight),
    sourceMode: value.sourceMode as Settings['sourceMode'],
    preset: value.preset as Settings['preset'],
    bufferMode: value.bufferMode as Settings['bufferMode'],
  };
  if (!BUFFER_MODES.includes(current.bufferMode)) throw new Error('Margen de búfer no válido.');
  if (typeof current.hideAdult !== 'boolean') throw new Error('Opción de contenido +18 no válida.');
  if (typeof current.managementLan !== 'boolean')
    throw new Error('Opción de gestión LAN no válida.');
  if (
    !TEST_MODE &&
    current.networkAddress !== 'all' &&
    !networks().some((n) => n.address === current.networkAddress)
  )
    throw new Error('La interfaz seleccionada no está disponible.');
  if (!['auto', 'libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf'].includes(current.encoder))
    throw new Error('Codificador no válido.');
  if (!EMIT_HEIGHTS.includes(current.maxHeight)) throw new Error('Resolución no válida.');
  if (!['auto', 'live', 'vod'].includes(current.sourceMode))
    throw new Error('Tipo de fuente no válido.');
  if (!['balanced', 'quality'].includes(current.preset))
    throw new Error('Perfil de calidad no válido.');
  return current;
}
async function adminHandler(req: IncomingMessage, res: ServerResponse) {
  security(res);
  if (!authorized(req)) {
    json(res, { error: 'Acceso local no autorizado.' }, 403);
    return;
  }
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${ADMIN_PORT}`);
    const path = url.pathname;
    if (path.startsWith('/api/assistant/')) {
      await assistantReady;
      if (shuttingDown || importing || uploading)
        throw new Error('Espera a que la biblioteca esté preparada.');
      if (req.method === 'GET' && path === '/api/assistant/guide/snapshot') {
        json(res, assistant.tvGuide('', -1));
        return;
      }
      if (req.method === 'GET' && path === '/api/assistant/guide') {
        json(
          res,
          assistant.tvGuide(
            url.searchParams.get('channel') || '',
            url.searchParams.get('summary') === '1' ? 0 : Number(url.searchParams.get('page') || 1),
          ),
        );
        return;
      }
      if (req.method === 'GET' && path === '/api/assistant/guide/progress') {
        json(res, assistant.guideProgress());
        return;
      }
      if (req.method === 'GET' && path === '/api/assistant/status') {
        json(res, await assistant.status());
        return;
      }
      if (req.method !== 'POST') {
        json(res, { error: 'Operación no encontrada.' }, 404);
        return;
      }
      const input = await body(req);
      const cancellation = new AbortController();
      const cancel = () => {
        if (!res.writableEnded) cancellation.abort();
      };
      res.once('close', cancel);
      try {
        let result: unknown;
        if (path === '/api/assistant/settings') result = await assistant.settings(input);
        else if (path === '/api/assistant/ratings')
          result = await assistant.ratings(input, cancellation.signal);
        else if (path === '/api/assistant/details')
          result = await assistant.details(input, cancellation.signal);
        else if (path === '/api/assistant/artwork')
          result = await assistant.artwork(input, cancellation.signal);
        else if (path === '/api/assistant/providers/connect')
          result = await assistant.connectProvider(input, cancellation.signal);
        else if (path === '/api/assistant/providers/disconnect')
          result = await assistant.disconnectProvider(input);
        else if (path === '/api/assistant/gemini/connect')
          result = await assistant.connect(input, cancellation.signal);
        else if (path === '/api/assistant/gemini/disconnect') result = await assistant.disconnect();
        else if (path === '/api/assistant/query' || path === '/api/assistant/resolve')
          result = await assistant.run(input, cancellation.signal);
        else if (path === '/api/assistant/guide/refresh')
          result = {
            text: await assistant.refreshGuide(input.query, input.revision, cancellation.signal, {
              channelId: typeof input.channelId === 'string' ? input.channelId : undefined,
            }),
          };
        else {
          json(res, { error: 'Operación no encontrada.' }, 404);
          return;
        }
        if (!res.destroyed) json(res, result);
      } finally {
        res.off('close', cancel);
      }
      return;
    }
    const category = url.searchParams.get('category');
    const catalogQuery: CatalogQuery = {
      hideAdult: settings.hideAdult,
      query: (url.searchParams.get('q') ?? '').slice(0, 200),
      group: url.searchParams.get('group') ?? undefined,
      category:
        category && ['tv', 'series', 'movies'].includes(category)
          ? (category as CatalogQuery['category'])
          : undefined,
      favorites: url.searchParams.get('favorites') === '1',
      seriesId: url.searchParams.get('series') ?? undefined,
      season: url.searchParams.has('season') ? Number(url.searchParams.get('season')) : undefined,
      page: Number(url.searchParams.get('page') ?? 1),
      limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined,
      sort: url.searchParams.get('sort') as CatalogQuery['sort'],
    };
    if (req.method === 'GET') {
      if (
        /^\/relay\/[0-9a-f-]{36}\/(?:\d+p|audio\d+)\/(?:index\.m3u8|segment_\d+\.ts)$/.test(path)
      ) {
        if (path.split('/')[2] !== engine.state.generation) {
          json(res, { error: 'La emisión ha cambiado.' }, 410);
          return;
        }
        if (path.endsWith('.m3u8')) {
          // Read by the output for basic televisions, whose players keep their own pace.
          const playlist = await engine.ownPaceList(path.split('/').slice(3).join('/'));
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Cache-Control': 'no-store',
          });
          res.end(playlist);
        } else await sendFile(res, HLS, path.slice('/relay/'.length), false, true);
      } else if (
        /^\/local\/[0-9a-f-]{36}\/(master\.m3u8|(?:\d+p|audio\d+|sub\d+)\/[a-zA-Z0-9_-]+\.(?:m3u8|ts|vtt|m4s|mp4))$/.test(
          path,
        )
      ) {
        if (path.split('/')[2] !== localEngine.state.generation) {
          json(res, { error: 'La reproducción local ha cambiado.' }, 410);
          return;
        }
        if (path.endsWith('.m3u8')) {
          const text = await localEngine.playlist(path.split('/').slice(3).join('/'), true);
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Cache-Control': 'no-store',
          });
          res.end(text);
        } else if (/\.(?:mp4|m4s)$/.test(path)) {
          const data = await localEngine.localFragment(path.split('/').slice(3).join('/'));
          res.writeHead(200, {
            'Content-Type': path.endsWith('.mp4') ? 'video/mp4' : 'video/iso.segment',
            'Content-Length': data.length,
            'Cache-Control': 'no-store',
          });
          res.end(data);
        } else if (path.endsWith('.vtt')) {
          const text = await localEngine.subtitleSegment(path.split('/').slice(3).join('/'));
          res.writeHead(200, {
            'Content-Type': 'text/vtt; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(text);
        } else await sendFile(res, localHls, path.slice('/local/'.length), false, true);
      } else if (path === '/api/bootstrap')
        json(res, {
          token,
          version: updater.state().current,
          status: status(),
          settings,
          networks: networks(),
          media,
          stats: catalog.stats(settings.hideAdult),
          playlists: await listPlaylists(),
        });
      else if (path === '/api/status') json(res, status());
      else if (path === '/api/update') json(res, updater.state());
      else if (path === '/api/playlists/source') {
        const source = await playlistStore.details(url.searchParams.get('filename') ?? '');
        json(res, { url: source?.url ?? null, api: source?.api });
      } else if (path === '/api/uninstall/status')
        json(res, browserCleanup ?? { id: null, done: false });
      else if (path === '/api/viewer-diagnostics')
        json(
          res,
          [...viewerDiagnostics.values()].filter(
            (item) => Date.now() - Number(item.receivedAt) < 120000,
          ),
        );
      else if (path === '/api/events') sse(req, res, events, status());
      else if (path === '/api/groups') json(res, catalog.groups(settings.hideAdult));
      else if (path === '/api/catchup/channels') {
        if (url.searchParams.get('refresh') === '1') catchup.clear();
        json(res, await catchup.channels(settings.hideAdult));
      } else if (path === '/api/catchup/guide')
        json(res, await catchup.guide(url.searchParams.get('channel') ?? '', settings.hideAdult));
      else if (path === '/api/library') {
        const library = catalog.library(catalogQuery);
        // The final picture of each series goes with its card, so it is not swapped later,
        // also while the list is being refreshed: what is saved does not depend on it.
        const posters = assistant.cachedPosters(library.items);
        // Cards that came without a picture get the one already found on the Internet; what is
        // still missing is asked for by the page once its cards are shown.
        const found = assistant.cachedArtwork(
          library.items.filter((item) => !(item.itemType === 'series' && posters[item.id])),
        );
        json(res, {
          ...library,
          items: library.items.map((item) => {
            const poster = (item.itemType === 'series' && posters[item.id]) || found[item.id];
            if (poster) return { ...item, poster };
            // Looked for already: the card draws its own at once and nothing is asked again.
            return found[item.id] === '' ? { ...item, noPicture: true } : item;
          }),
        });
      } else if (/^\/api\/series\/[a-f0-9]{24}$/.test(path)) {
        const found = catalog.series(path.split('/')[3], settings.hideAdult);
        const poster = found
          ? assistant.cachedPosters([found])[found.id] || assistant.cachedArtwork([found])[found.id]
          : '';
        const detail = found && poster ? { ...found, poster } : found;
        json(res, detail ?? { error: 'Serie no encontrada.' }, detail ? 200 : 404);
      } else if (path === '/api/catalog') {
        json(res, catalog.page(catalogQuery));
      } else if (path === '/api/media') {
        media = await inspectMedia(ROOT);
        json(res, media);
      } else if (path === '/api/health')
        json(res, {
          ok: true,
          name: 'localcast',
          pid: process.pid,
          buildId: process.env.LOCALCAST_BUILD_ID ?? null,
        });
      else if (path.startsWith('/api/')) json(res, { error: 'Operación no encontrada.' }, 404);
      else await serveWeb(req, res, path);
      return;
    }
    if (req.method !== 'POST') {
      json(res, { error: 'Método no permitido.' }, 405);
      return;
    }
    if (path === '/api/playlists/upload' || path === '/api/playlists/download') {
      if (importing || uploading) throw new Error('Espera a que termine la importación actual.');
      const filename = url.searchParams.get('filename') ?? '';
      if (Number(req.headers['content-length'] ?? 0) > MAX_PLAYLIST_BYTES)
        throw new Error('La lista supera el máximo de 512 MB.');
      uploading = true;
      broadcast();
      try {
        let saved: string;
        if (path === '/api/playlists/download') {
          const input = await body(req, 512 * 1024);
          if (typeof input.url !== 'string') throw new Error('Pega el enlace de la lista M3U.');
          saved = await playlistStore.download(input.url, undefined, input.api);
        } else {
          saved = await playlistStore.upload(req, filename);
        }
        await importCatalog(saved);
        json(res, { ok: true, filename: saved, playlists: await listPlaylists() }, 202);
      } finally {
        uploading = false;
        broadcast();
      }
      return;
    }
    const input = await body(req);
    if (path === '/api/playlists/portals') {
      json(res, { origins: await discover(input.endpoint) });
    } else if (path === '/api/uninstall/prepare') {
      if (typeof input.id !== 'string' || !/^[a-f0-9]{32}$/.test(input.id))
        throw new Error('Identificador de desinstalación no válido.');
      browserCleanup = { id: input.id, done: false };
      json(res, { ok: true });
    } else if (path === '/api/uninstall/browser-cleaned') {
      if (!browserCleanup || input.id !== browserCleanup.id)
        throw new Error('La solicitud de desinstalación ha cambiado.');
      browserCleanup.done = true;
      json(res, { ok: true });
    } else if (path === '/api/import') {
      if (importing || uploading) throw new Error('Espera a que termine la importación actual.');
      uploading = true;
      broadcast();
      try {
        const filename = await playlistStore.refresh(
          String(input.filename ?? ''),
          undefined,
          input.api,
        );
        await importCatalog(filename);
        json(res, { ok: true }, 202);
      } finally {
        uploading = false;
        broadcast();
      }
    } else if (path === '/api/favorite') {
      catalog.favorite(String(input.id ?? ''), input.favorite === true);
      json(res, { ok: true, stats: catalog.stats(settings.hideAdult) });
    } else if (path === '/api/settings') {
      const next = validateSettings({ ...settings, ...input });
      const playbackSettingsChanged = (
        ['networkAddress', 'encoder', 'maxHeight', 'sourceMode', 'preset', 'managementLan'] as const
      ).some((key) => next[key] !== settings[key]);
      if (
        playbackSettingsChanged &&
        (coordinator.active ||
          localCoordinator.active ||
          !['idle', 'error'].includes(engine.state.phase))
      )
        throw new Error('Detén la emisión y la reproducción local antes de cambiar los ajustes.');
      await writeFile(resolve(DATA, 'settings.json'), JSON.stringify(next, null, 2), {
        mode: 0o600,
      });
      settings = next;
      assistant.invalidate();
      json(res, settings);
    } else if (path === '/api/encoder/check') {
      // Ajustes asks whether this computer keeps real time at a resolution above 1080p.
      const next = validateSettings({ ...settings, ...input });
      if (!media.available)
        throw new Error('Faltan las herramientas multimedia. Ejecuta Preparar.cmd.');
      if (
        encoderCheck ||
        !['idle', 'error'].includes(engine.state.phase) ||
        localCoordinator.active
      )
        throw new Error('Detén la emisión y la reproducción local para medir el codificador.');
      const running = checkEncoding(ROOT, next, next.maxHeight, resolve(RUNTIME, 'encoder-check'));
      encoderCheck = running;
      try {
        json(res, await running);
      } finally {
        encoderCheck = null;
      }
    } else if (['/api/start', '/api/demo', '/api/local/start', '/api/local/demo'].includes(path)) {
      if (!media.available)
        throw new Error('Faltan las herramientas multimedia. Ejecuta Preparar.cmd.');
      const channel = path.endsWith('/demo')
        ? {
            id: 'demo',
            name: 'Carta de ajuste',
            group: 'Prueba local',
            favorite: false,
            kind: 'live' as const,
            url: 'https://invalid.localcast.example/demo',
          }
        : String(input.id ?? '').startsWith('catchup:')
          ? await catchup.resolve(String(input.id), settings.hideAdult)
          : catalog.get(String(input.id ?? ''));
      if (!channel) throw new Error('No se encuentra el contenido seleccionado.');
      if (
        input.position !== undefined &&
        (typeof input.position !== 'number' ||
          !Number.isFinite(input.position) ||
          input.position < 0)
      )
        throw new Error('La posición guardada no es válida.');
      (path.startsWith('/api/local/') ? localCoordinator : coordinator).select(
        channel,
        path.endsWith('/demo'),
        { offset: input.position as number | undefined },
      );
      json(res, { ok: true }, 202);
    } else if (path === '/api/control' || path === '/api/local/control') {
      (path === '/api/control' ? coordinator : localCoordinator).control(input as PlaybackControl);
      json(res, { ok: true }, 202);
    } else if (path === '/api/local/stop') {
      await localCoordinator.stop();
      json(res, status());
    } else if (path === '/api/local/retry' || path === '/api/retry') {
      (path === '/api/local/retry' ? localCoordinator : coordinator).retry(
        input.automatic === true,
        typeof input.generation === 'string' ? input.generation : undefined,
      );
      json(res, { ok: true }, 202);
    } else if (path === '/api/local/progress') {
      localEngine.reportLocal(
        String(input.generation ?? ''),
        Number(input.position),
        input.paused as boolean,
      );
      json(res, { ok: true });
    } else if (path === '/api/cast/discover') {
      // Test mode never sends traffic outside loopback.
      const interfaces = TEST_MODE ? [] : networks().filter(managementNetwork);
      json(res, { devices: await findTelevisions(interfaces.map((network) => network.address)) });
    } else if (path === '/api/cast/start') {
      casts.start(
        {
          address: String(input.address ?? '').trim(),
          name: String(input.name || 'Chromecast').slice(0, 80),
          ...(input.kind === 'firetv' ? { kind: 'firetv' as const } : {}),
        },
        input.quality === undefined ? undefined : Number(input.quality),
      );
      json(res, { ok: true }, 202);
    } else if (path === '/api/cast/stop') {
      await casts.stop(typeof input.address === 'string' ? input.address : undefined);
      json(res, status());
    } else if (path === '/api/stop') {
      await coordinator.stop();
      json(res, status());
    } else if (path === '/api/update/download') {
      // The panel follows the progress by asking for /api/update.
      void updater.download().catch(() => {});
      json(res, updater.state(), 202);
    } else if (path === '/api/update/install') {
      await updater.install();
      json(res, updater.state());
    } else if (path === '/api/shutdown') {
      json(res, { ok: true });
      setTimeout(() => void shutdown(), 100);
    } else json(res, { error: 'Operación no encontrada.' }, 404);
  } catch (error) {
    if (!res.headersSent)
      json(
        res,
        {
          error: redact(
            error instanceof Error ? error.message : 'No se pudo completar la operación.',
          ),
        },
        400,
      );
    else res.destroy();
  }
}

const admin = createServer((req, res) => {
  void adminHandler(req, res);
});
admin.headersTimeout = 10000;
admin.requestTimeout = 15000;
admin.on('connection', (socket) => {
  adminSockets.add(socket);
  socket.on('close', () => adminSockets.delete(socket));
});
await new Promise<void>((ready, reject) => {
  admin.once('error', reject);
  admin.listen(ADMIN_PORT, '127.0.0.1', () => {
    admin.off('error', reject);
    ready();
  });
});
await engine.clearOutput();
await localEngine.clearOutput();
await legacyHls.clearOutput();
admin.on('error', () => void shutdown());
await writeFile(
  resolve(RUNTIME, 'session.json'),
  JSON.stringify({
    pid: process.pid,
    session,
    adminPort: ADMIN_PORT,
    startedAt: new Date().toISOString(),
  }),
  { mode: 0o600 },
);
firewall.start();
void inspectMedia(ROOT).then((result) => {
  media = result;
  broadcast();
});
console.log(`Localcast: http://127.0.0.1:${ADMIN_PORT}`);
console.log(
  TEST_MODE
    ? 'Modo de prueba: espectadores solo en loopback; firewall sin cambios.'
    : 'Panel local preparado. No se recibe ninguna fuente hasta que selecciones emitir.',
);
// A while after start-up, so that the catalogue is not kept waiting for it.
setTimeout(() => void updater.check(), 8000).unref();
const guideMaintenance = setInterval(() => void maintainGuide(), 60000);
guideMaintenance.unref();
const heartbeat = setInterval(() => {
  for (const res of [...events, ...viewerEvents]) res.write(': heartbeat\n\n');
}, 10000);
heartbeat.unref();

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  panels.dispose();
  clearInterval(heartbeat);
  clearInterval(guideMaintenance);
  startupCancellation.abort();
  await assistant.close();
  await initialization;
  if (worker) await worker.terminate();
  await casts.close();
  await coordinator.stop();
  await legacyHls.close();
  await localCoordinator.stop();
  await firewall.close();
  for (const res of events) res.end();
  events.clear();
  for (const socket of adminSockets) socket.destroy();
  await new Promise<void>((done) => admin.close(() => done()));
  catalog.close();
  await rm(resolve(RUNTIME, 'session.json'), { force: true });
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('uncaughtException', (error) => {
  console.error(redact(error.message));
  void shutdown();
});

// One attempt per server process, independent of panels, browser reloads and SSE reconnects.
initialization = initializeCatalog();
