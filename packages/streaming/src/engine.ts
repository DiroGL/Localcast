import { EventEmitter } from 'node:events';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readdir, rm, stat, readFile, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  Encoder,
  PrivateChannel,
  Settings,
  StreamState,
  PlaybackControl,
} from '../../shared/src/index.js';
import { archiveInput, mediaPaths, probe, type Probe } from './media.js';
import { makeVariants, sourceVariant, limitedVariant, buildHlsArgs, LOCAL_HEIGHTS } from './hls.js';
import { capture, redact } from './process.js';
import { mediaEnv } from './dns-proxy.js';
import { encoderTakes, pickEncoder } from './encoder-check.js';
import { EncodingPace, encoderBehind, holdAhead, playbackStalled } from './progress.js';
import {
  localVodBufferSeconds,
  serverPlan,
  OWN_PLAYER_REACH,
  SHARED_LEAD,
} from '../../shared/src/playback-buffer.js';
import { mp4DecodeTime, mp4Timescale, removeMp4Edits, retimeMp4Fragment } from './mp4.js';
import {
  addSubtitleGroups,
  playlistSegments,
  mediaStorageName,
  publicPlaylist,
  addProgramDateTime,
  retimeWebVtt,
  subtitlePlaylist,
  sliceWebVtt,
  withoutTail,
} from './playlists.js';

export const idleState = (): StreamState => ({
  phase: 'idle',
  generation: null,
  channel: null,
  variants: [],
  startedAt: null,
  message: 'Selecciona contenido para comenzar.',
  encoder: null,
  speed: null,
  playback: null,
});
export interface PlaybackOptions {
  reconnecting?: boolean;
  compatible?: boolean;
  maxHeight?: number;
  probe?: Probe;
  encoder?: Encoder;
  offset?: number;
  audio?: number | null;
  subtitle?: number | null;
  paused?: boolean;
}

export class StreamEngine extends EventEmitter {
  state: StreamState = idleState();
  private child: ChildProcessWithoutNullStreams | null = null;
  private abort: AbortController | null = null;
  private sweep: NodeJS.Timeout | null = null;
  private stopping = false;
  private progressAt = 0;
  private endTimer: NodeJS.Timeout | null = null;
  private sourceInfo: Probe | null = null;
  private plan = serverPlan('auto');
  private held = false;
  private reserveHeld = false;
  /** Set when the broadcast must be clocked by video frames and held back by the engine. */
  private frameRate = 0;
  private encodingEnded = false;
  /** Emitir: where the last whole piece of every list a player needs ends, in film seconds. */
  private publishedUntil = 0;
  /** Emitir: how fast the encoder goes while it is let run, to tell when it cannot keep up. */
  private pace = new EncodingPace();
  private tick: NodeJS.Timeout | null = null;
  private clockAt = 0;
  private checking = false;
  private reconnecting = false;
  private mediaOrigin = 0;
  /** MPEG-TS time of the first broadcast frame, which the subtitle cues count from. */
  private transportStart = 0;
  private playlistClocks = new Map<string, { start: number; shift: number; scale: number }>();
  constructor(
    readonly root: string,
    readonly hlsRoot: string,
    readonly localOnly = false,
  ) {
    super();
  }
  private update(patch: Partial<StreamState>) {
    if (this.reconnecting && (patch.phase === 'probing' || patch.phase === 'preparing'))
      patch = { ...patch, phase: 'reconnecting', message: 'Reconectando…' };
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
  }
  cancel() {
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.abort?.abort();
    if (this.child && !this.child.killed) this.child.stdin.write('q\n', () => {});
  }
  control(input: PlaybackControl): PlaybackOptions {
    const playback = this.state.playback;
    if (this.state.phase !== 'live' || !playback || !this.sourceInfo)
      throw new Error('Espera a que termine de preparar la reproducción.');
    if (
      input.compatible !== undefined &&
      (!this.localOnly || input.compatible !== true || input.generation !== this.state.generation)
    )
      throw new Error(
        'El modo compatible solo se puede activar para la reproducción local actual.',
      );
    if (
      input.maxHeight !== undefined &&
      (!this.localOnly ||
        this.state.encoder === 'copy' ||
        !LOCAL_HEIGHTS.includes(input.maxHeight) ||
        input.generation !== this.state.generation)
    )
      throw new Error('La calidad solo se puede reducir en la reproducción local actual.');
    if (input.seek !== undefined && (!playback.seekable || !Number.isFinite(input.seek)))
      throw new Error('Esta fuente no permite cambiar de posición.');
    if (input.paused !== undefined && (typeof input.paused !== 'boolean' || !playback.seekable))
      throw new Error('Los canales en directo no se pueden pausar.');
    for (const [key, tracks] of [
      ['audio', playback.audioTracks],
      ['subtitle', playback.subtitleTracks],
    ] as const) {
      if (
        input[key] !== undefined &&
        input[key] !== null &&
        !tracks.some((track) => track.index === input[key] && track.supported)
      )
        throw new Error('La pista seleccionada no está disponible o no es compatible.');
    }
    return {
      compatible: playback.compatible || input.compatible === true,
      maxHeight: input.maxHeight ?? playback.maxHeight,
      probe: this.sourceInfo,
      ...(this.state.encoder && this.state.encoder !== 'copy'
        ? { encoder: this.state.encoder as Encoder }
        : {}),
      offset: playback.seekable
        ? Math.max(
            0,
            Math.min(
              input.seek ?? playback.position,
              Math.max(0, (playback.duration ?? Infinity) - 2),
            ),
          )
        : 0,
      audio: input.audio === undefined ? playback.audio : input.audio,
      subtitle: input.subtitle === undefined ? playback.subtitle : input.subtitle,
      paused: input.paused === undefined ? playback.paused : input.paused,
    };
  }
  changePlayback(input: PlaybackControl): boolean {
    const options = this.control(input);
    const playback = this.state.playback!;
    const oldBitmap = playback.subtitleTracks.find(
      (track) => track.index === playback.subtitle,
    )?.bitmap;
    const nextBitmap = playback.subtitleTracks.find(
      (track) => track.index === options.subtitle,
    )?.bitmap;
    if (
      options.compatible !== Boolean(playback.compatible) ||
      options.maxHeight !== playback.maxHeight ||
      input.seek !== undefined ||
      (options.subtitle !== playback.subtitle && (oldBitmap || nextBitmap))
    )
      return false;
    this.clockAt = performance.now();
    this.update({
      playback: {
        ...playback,
        audio: options.audio ?? null,
        subtitle: options.subtitle ?? null,
        paused: options.paused ?? false,
      },
    });
    this.syncHold();
    return true;
  }
  reportLocal(generation: string, position: number, paused: boolean) {
    const playback = this.state.playback;
    if (
      !this.localOnly ||
      generation !== this.state.generation ||
      !playback ||
      this.state.phase !== 'live'
    )
      return;
    if (!Number.isFinite(position) || typeof paused !== 'boolean')
      throw new Error('Posición no válida.');
    this.update({
      playback: {
        ...playback,
        position: Math.max(playback.offset, Math.min(position, playback.encodedUntil)),
        paused: playback.seekable ? paused : false,
      },
    });
    this.syncHold();
  }
  async playlist(name: string, _local = false): Promise<string> {
    if (/^sub\d+\/index\.m3u8$/.test(name)) {
      const video = await this.playlist(`${this.state.variants[0]?.name}/index.m3u8`).catch(
        () => '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n',
      );
      return subtitlePlaylist(video);
    }
    const path = resolve(this.hlsRoot, this.state.generation!, mediaStorageName(name));
    const original = publicPlaylist(await readFile(path, 'utf8'));
    const playback = this.state.playback;
    if (name === 'master.m3u8') {
      const master = addSubtitleGroups(original, playback?.subtitleTracks ?? []);
      // EVENT playlists remain "live" until encoding ends. Give every rendition
      // the requested VOD start, so delayed audio never starts at the live edge.
      // A shared film needs it too: a device that started at the end of the list
      // would join past everyone else (up to a minute when prepared far ahead) and
      // without the reserve kept behind that end.
      if (!playback?.seekable) return master;
      let from = 0;
      if (!this.localOnly) {
        // The list slides: count from its first piece, each two seconds long.
        const video = await this.playlist(`${this.state.variants[0]?.name}/index.m3u8`);
        from = (playlistSegments(video)[0]?.sequence ?? 0) * 2;
      }
      return master.replace(
        '#EXTM3U',
        `#EXTM3U\n#EXT-X-START:TIME-OFFSET=${Math.max(0, playback.position - playback.offset - from)},PRECISE=NO`,
      );
    }
    const clock = this.playlistClocks.get(name.split('/')[0]);
    if (this.localOnly)
      return clock === undefined ? original : addProgramDateTime(original, clock.start);
    // Players need a shared clock to keep a sliding subtitle list beside the video one.
    if (!playback?.subtitleTracks.some((track) => track.supported && !track.bitmap))
      return original;
    const first = Number(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(original)?.[1] ?? 0);
    return addProgramDateTime(original, first * 2);
  }
  private farAhead() {
    return !this.localOnly && this.plan.burst > OWN_PLAYER_REACH;
  }
  /**
   * A video or audio list for a player that starts at its end by itself instead of following the
   * shared position: it ends a few seconds past that position, however much is prepared.
   */
  async ownPaceList(name: string) {
    const list = await this.playlist(name);
    const playback = this.state.playback;
    if (!playback?.seekable || !this.farAhead()) return list;
    return withoutTail(list, playback.encodedUntil - playback.position - OWN_PLAYER_REACH);
  }
  async localFragment(name: string) {
    const bytes = await readFile(
      resolve(this.hlsRoot, this.state.generation!, mediaStorageName(name)),
    );
    const clock = this.playlistClocks.get(name.split('/')[0]);
    if (!this.localOnly || !clock) throw new Error('La pista no está preparada.');
    if (name.endsWith('.mp4')) removeMp4Edits(bytes);
    else retimeMp4Fragment(bytes, clock.scale, clock.shift);
    return bytes;
  }
  /** The cues that go with one video segment, cut from the file FFmpeg keeps writing. */
  async subtitleSegment(name: string) {
    const parts = /^(sub\d+)\/segment_(\d+)\.vtt$/.exec(name);
    if (!parts) throw new Error('La pista no está preparada.');
    const text = await readFile(
      resolve(this.hlsRoot, this.state.generation!, parts[1], mediaStorageName('cues.vtt')),
      'utf8',
    ).catch(() => '');
    const sequence = Number(parts[2]);
    if (!this.localOnly)
      // Forced keyframes cut the broadcast every two seconds, even after it leaves the list.
      return sliceWebVtt(
        text,
        sequence * 2,
        sequence * 2 + 2,
        `X-TIMESTAMP-MAP=MPEGTS:${this.transportStart},LOCAL:00:00:00.000\n`,
      );
    const video = this.state.variants[0]?.name;
    const segment = playlistSegments(await this.playlist(`${video}/index.m3u8`)).find(
      (item) => item.sequence === sequence,
    );
    const clock = this.playlistClocks.get(video!);
    if (!segment || !clock) throw new Error('La pista no está preparada.');
    const start = clock.start + segment.start;
    return sliceWebVtt(retimeWebVtt(text, -this.mediaOrigin), start, start + segment.duration);
  }
  private async readTransportStart(output: string, variant: string) {
    const pts = await capture(
      mediaPaths(this.root).ffprobe,
      [
        '-v',
        'error',
        '-select_streams',
        'v',
        '-show_entries',
        'packet=pts_time',
        '-read_intervals',
        '%+#1',
        '-of',
        'csv=p=0',
        resolve(output, variant, mediaStorageName('segment_000000.ts')),
      ],
      { timeout: 5000 },
    ).catch(() => '');
    // FFmpeg's MPEG-TS muxer starts at 1.4 s, should the segment not be readable.
    return Math.round((Number.parseFloat(pts) || 1.4) * 90000);
  }
  private async readPlaylistClock(output: string, track: string) {
    const folder = resolve(output, track);
    const list = publicPlaylist(
      await readFile(resolve(folder, mediaStorageName('index.m3u8')), 'utf8'),
    );
    const init = /#EXT-X-MAP:URI="([a-zA-Z0-9_-]+\.mp4)"/.exec(list)?.[1];
    const segments = playlistSegments(list);
    const first = segments[0];
    if (!init || !first) throw new Error('La pista todavía no está preparada.');
    const file = await open(resolve(folder, mediaStorageName(first.uri)), 'r');
    try {
      // The movie/fragment headers are small; no media payload needs to be copied.
      const header = Buffer.alloc(128 * 1024);
      const { bytesRead } = await file.read(header, 0, header.length, 0);
      const initBytes = await readFile(resolve(folder, mediaStorageName(init)));
      const fragment = header.subarray(0, bytesRead);
      const raw = mp4DecodeTime(initBytes, fragment);
      const start = mp4DecodeTime(initBytes, fragment, true);
      const scale = mp4Timescale(initBytes);
      if (raw === null || start === null || scale === null)
        throw new Error('No se pudo leer el reloj de la pista.');
      this.playlistClocks.set(track, { start, shift: start - raw, scale });
      return segments.reduce((end, segment) => Math.max(end, segment.start + segment.duration), 0);
    } finally {
      await file.close();
    }
  }
  async stop(immediate = false) {
    this.stopping = true;
    await Promise.all(this.listeners('before-stop').map((listener) => Promise.resolve(listener())));
    if (this.tick) {
      clearInterval(this.tick);
      this.tick = null;
    }
    this.hold(false);
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.abort?.abort();
    if (this.sweep) {
      clearInterval(this.sweep);
      this.sweep = null;
    }
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((done) => {
        const timer = setTimeout(() => {
          child.kill();
        }, 2500);
        const hard = setTimeout(done, 4500);
        child.once('close', () => {
          clearTimeout(timer);
          clearTimeout(hard);
          done();
        });
        // Replacement output is discarded. Killing our supervisor closes its
        // Windows job and the owned FFmpeg immediately, including blocked reads.
        if (immediate) child.kill();
        else child.stdin.write('q\n', () => {});
      });
    }
    this.child = null;
    this.playlistClocks.clear();
    this.mediaOrigin = 0;
    this.encodingEnded = false;
    this.abort = null;
    await this.clearOutput();
    this.state = idleState();
    if (!immediate) this.emit('state', this.state);
    this.stopping = false;
  }
  async clearOutput() {
    await mkdir(this.hlsRoot, { recursive: true });
    for (const item of await readdir(this.hlsRoot, { withFileTypes: true })) {
      if (/^[0-9a-f-]{36}$/.test(item.name) && item.isDirectory())
        await rm(resolve(this.hlsRoot, item.name), {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 100,
        });
    }
  }
  async start(
    channel: PrivateChannel,
    settings: Settings,
    demo = false,
    options: PlaybackOptions = {},
  ): Promise<void> {
    this.reconnecting = Boolean(options.reconnecting);
    this.plan = serverPlan(settings.bufferMode);
    const controller = new AbortController();
    this.abort = controller;
    const signal = controller.signal;
    const { url: _url, userAgent: _agent, referer: _referer, ...safe } = channel;
    this.update({
      ...idleState(),
      behind: false,
      phase: 'probing',
      channel: safe,
      message: 'Analizando la fuente seleccionada…',
    });
    const inputChannel = await archiveInput(channel, signal);
    const probed: Probe =
      options.probe ??
      (demo
        ? {
            width: 1280,
            height: 720,
            fps: 25,
            audio: true,
            duration: null,
            interlaced: false,
            audioTracks: [
              {
                index: 0,
                label: 'Tono de prueba',
                language: 'und',
                codec: 'pcm',
                default: true,
                supported: true,
              },
            ],
          }
        : await probe(this.root, inputChannel, signal));
    const info = channel.catchup
      ? { ...probed, duration: channel.catchup.end - channel.catchup.start }
      : probed;
    this.sourceInfo = info;
    const audioTracks = info.audioTracks ?? [];
    const audio =
      options.audio === undefined
        ? ((audioTracks.find((t) => t.default) ?? audioTracks[0])?.index ??
          (info.audio ? undefined : null))
        : options.audio;
    const subtitle = options.subtitle ?? null;
    const seekable = Boolean(
      info.duration &&
      (channel.catchup || settings.sourceMode !== 'live') &&
      channel.kind !== 'live' &&
      !demo,
    );
    const offset = seekable
      ? Math.max(0, Math.min(options.offset ?? 0, Math.max(0, (info.duration ?? 0) - 2)))
      : 0;
    this.held = false;
    this.reserveHeld = false;
    this.encodingEnded = false;
    this.publishedUntil = offset;
    this.pace.reset();
    // FFmpeg's reported time follows the furthest subtitle cue, not the encoded video.
    this.frameRate =
      !this.localOnly &&
      seekable &&
      info.subtitleTracks?.some((track) => track.supported && !track.bitmap)
        ? Math.min(60, info.fps)
        : 0;
    this.update({
      playback: {
        compatible: this.localOnly && Boolean(options.compatible),
        duration: info.duration,
        offset,
        position: offset,
        seekable,
        audioTracks,
        subtitleTracks: info.subtitleTracks ?? [],
        audio: audio ?? null,
        subtitle,
        paused: options.paused ?? false,
        encodedUntil: offset,
      },
    });
    if (signal.aborted) throw new Error('Operación cancelada.');
    let variants = this.localOnly ? [sourceVariant(info)] : makeVariants(info, settings.maxHeight);
    const bitmap = info.subtitleTracks?.some((track) => track.index === subtitle && track.bitmap);
    const copyVideo = this.localOnly && !demo && !bitmap && !options.compatible;
    const encoder = copyVideo
      ? 'libx264'
      : settings.encoder === 'auto' && options.encoder
        ? options.encoder
        : await pickEncoder(this.root, settings.encoder, variants[variants.length - 1], signal);
    let note = '';
    if (
      !this.localOnly &&
      variants[0].height > 1080 &&
      encoder !== 'libx264' &&
      !(await encoderTakes(this.root, encoder, variants[0], signal))
    ) {
      const wanted = variants[0].name;
      variants = makeVariants(info, 1080);
      note = ` La tarjeta gráfica no admite ${wanted}: se emite a ${variants[0].name}.`;
    }
    if (this.localOnly && !copyVideo) {
      // The processor alone cannot convert more than 1080p in time.
      const limit = options.maxHeight ?? (encoder === 'libx264' ? 1080 : info.height);
      if (limit < info.height) {
        variants = [limitedVariant(info, limit)];
        this.state.playback!.maxHeight = limit;
      }
    }
    const generation = randomUUID();
    const output = resolve(this.hlsRoot, generation).replace(/\\/g, '/');
    await mkdir(output, { recursive: true });
    for (const variant of variants) await mkdir(resolve(output, variant.name), { recursive: true });
    for (const track of audioTracks)
      await mkdir(resolve(output, `audio${track.index}`), { recursive: true });
    if (!audioTracks.length && info.audio)
      await mkdir(resolve(output, 'audio0'), { recursive: true });
    for (const track of info.subtitleTracks?.filter((t) => t.supported && !t.bitmap) ?? [])
      await mkdir(resolve(output, `sub${track.index}`), { recursive: true });
    this.update({
      phase: 'preparing',
      generation,
      variants,
      encoder: copyVideo ? 'copy' : encoder,
      message: 'Preparando la señal para reproducir…',
    });
    const args = buildHlsArgs({
      channel: inputChannel,
      demo,
      probe: info,
      settings,
      variants,
      encoder,
      output,
      offset,
      audio,
      subtitle,
      sourceQuality: this.localOnly,
      compatible: this.localOnly && options.compatible,
      enginePaced: this.frameRate > 0,
    });
    const paths = mediaPaths(this.root);
    const env = demo ? undefined : await mediaEnv(inputChannel.url);
    const child = spawn(
      process.platform === 'win32' ? paths.host : paths.ffmpeg,
      process.platform === 'win32' ? [String(process.pid), paths.ffmpeg, ...args] : args,
      {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env,
      },
    );
    this.child = child;
    let exited = false,
      failed = '',
      diagnostic = '',
      progressBuffer = '',
      lastOutputTime = -1;
    this.progressAt = performance.now();
    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => {
      diagnostic = (diagnostic + redact(chunk.toString())).slice(-5000);
    });
    child.stdout.on('data', (chunk) => {
      progressBuffer += chunk.toString();
      const lines = progressBuffer.split(/\r?\n/);
      progressBuffer = lines.pop() ?? '';
      for (const line of lines) {
        if (this.frameRate && this.state.playback && line.startsWith('frame=')) {
          const encoded = offset + Number(line.slice(6)) / this.frameRate;
          this.measurePace(encoded);
          if (Number.isFinite(encoded))
            this.state = {
              ...this.state,
              playback: {
                ...this.state.playback,
                encodedUntil: Math.min(info.duration ?? Infinity, encoded),
              },
            };
          if (this.state.phase === 'live') this.syncHold();
          // Unpaced it would run far ahead before going live, but holding it before the
          // pieces it waits for (SHARED_LEAD, plus the one being written) exist would keep it
          // from ever getting there.
          else if (encoded - offset >= SHARED_LEAD + 4) this.hold(true);
        }
        if (line.startsWith('out_time_us=')) {
          const outputTime = Number(line.slice(12));
          if (Number.isFinite(outputTime) && outputTime > lastOutputTime) {
            if (!this.localOnly) this.progressAt = performance.now();
            lastOutputTime = outputTime;
            if (!this.frameRate) this.measurePace(offset + outputTime / 1_000_000);
            if (this.state.playback && !this.localOnly && !this.frameRate)
              this.state = {
                ...this.state,
                playback: {
                  ...this.state.playback,
                  encodedUntil: Math.min(
                    info.duration ?? Infinity,
                    offset + Math.max(0, outputTime / 1_000_000),
                  ),
                  ...(!seekable && !this.localOnly
                    ? { position: offset + Math.max(0, outputTime / 1_000_000 - 4) }
                    : {}),
                },
              };
          }
        }
        if (line.startsWith('speed=')) {
          const speed = parseFloat(line.slice(6));
          this.update({ speed: Number.isFinite(speed) ? speed : null });
        }
      }
    });
    child.once('error', () => {
      failed = 'No se pudo iniciar FFmpeg. Ejecuta Preparar.cmd.';
      exited = true;
    });
    child.once('close', (code) => {
      exited = true;
      this.encodingEnded = code === 0;
      if (code !== 0) {
        failed = `La fuente no pudo emitirse (${code}). ${diagnostic.slice(-450)}`;
        if (!this.stopping) {
          console.warn('E103', JSON.stringify({ event: 'media-process-exit', code }));
        }
      }
      if (!this.stopping && this.state.phase === 'live') this.finishOutput(failed || null);
    });
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      if (signal.aborted) throw new Error('Operación cancelada.');
      try {
        const ready = await Promise.all([
          stat(resolve(output, mediaStorageName('master.m3u8'))),
          ...variants.map((v) => stat(resolve(output, v.name, mediaStorageName('index.m3u8')))),
        ]);
        if (
          ready.every((s) => s.size > 0) &&
          (!seekable ||
            this.localOnly ||
            // Started paused, nobody plays yet and the encoder is held at its short reserve.
            options.paused ||
            (await this.publishedFrom(output, variants, info.duration, offset)))
        ) {
          if (!this.localOnly && info.subtitleTracks?.some((t) => t.supported && !t.bitmap))
            this.transportStart = await this.readTransportStart(output, variants[0].name);
          if (this.localOnly) {
            const tracks = [
              ...variants.map((v) => v.name),
              ...audioTracks.map((t) => `audio${t.index}`),
            ];
            if (!audioTracks.length && info.audio) tracks.push('audio0');
            const required = this.requiredMediaTracks();
            const ends = await Promise.all(
              tracks.map(async (track) => {
                try {
                  return await this.readPlaylistClock(output, track);
                } catch (error) {
                  // An alternative audio may already have ended at this minute.
                  // It must not hold a usable selected audio/video until E203.
                  if (required.has(track)) throw error;
                  return 0;
                }
              }),
            );
            const origin = Math.min(
              ...[...this.playlistClocks.values()].map((clock) => clock.start),
            );
            this.mediaOrigin = origin;
            for (const clock of this.playlistClocks.values()) {
              clock.start -= origin;
              clock.shift -= origin;
            }
            // A fast start can publish HLS before FFmpeg's next one-second
            // progress report. Use completed fragments for the initial bound,
            // so immediately pausing still permits reporting the played position.
            const prepared =
              offset +
              Math.min(
                ...ends.flatMap((end, i) =>
                  this.requiredMediaTracks().has(tracks[i])
                    ? [end + this.playlistClocks.get(tracks[i])!.start]
                    : [],
                ),
              );
            this.state.playback!.encodedUntil = Math.max(
              this.state.playback!.encodedUntil,
              Math.min(info.duration ?? Infinity, prepared),
            );
          }
          break;
        }
      } catch {
        /* HLS is still preparing. */
      }
      if (exited)
        throw new Error(failed || 'El contenido terminó antes de poder iniciar la emisión.');
      await delay(50);
    }
    if (Date.now() >= deadline)
      throw new Error(
        'La fuente no produjo vídeo a tiempo. Comprueba el enlace o reduce la calidad.',
      );
    if (signal.aborted) throw new Error('Operación cancelada.');
    this.update({
      phase: 'live',
      startedAt: new Date().toISOString(),
      message: `Emisión compartida activa en las redes seleccionadas.${note}`,
    });
    this.progressAt = performance.now();
    this.clockAt = performance.now();
    this.syncHold();
    this.tick = setInterval(() => this.advanceClock(), 500);
    this.tick.unref();
    this.sweep = setInterval(() => void this.checkOutput(output), 1500);
    this.sweep.unref();
    if (exited) this.finishOutput(failed || null);
  }
  private finishOutput(error: string | null) {
    if (error) {
      this.emit('ended', { error });
      return;
    }
    if (this.state.playback?.seekable) return;
    // Leave final segments available while the players drain their HLS buffer.
    if (!this.endTimer)
      this.endTimer = setTimeout(() => {
        this.endTimer = null;
        this.emit('ended', { error: null });
      }, 12000);
    this.endTimer.unref();
  }
  private async checkOutput(output: string) {
    if (this.state.phase !== 'live' || this.checking) return;
    const generation = this.state.generation;
    this.checking = true;
    try {
      let bytes = 0;
      const mediaEnds: number[] = [];
      const publishedEnds = new Map<string, number>();
      const requiredTracks = this.requiredMediaTracks();
      for (const directory of await readdir(output, { withFileTypes: true })) {
        if (!directory.isDirectory()) continue;
        const folder = resolve(output, directory.name);
        const segments = playlistSegments(
          publicPlaylist(
            await readFile(resolve(folder, mediaStorageName('index.m3u8')), 'utf8').catch(() => ''),
          ),
        );
        const retained = new Set(segments.map((segment) => mediaStorageName(segment.uri)));
        const firstRetainedSequence = segments[0]?.sequence;
        if (
          this.localOnly &&
          requiredTracks.has(directory.name) &&
          this.playlistClocks.has(directory.name) &&
          segments.length
        ) {
          const clock = this.playlistClocks.get(directory.name)!;
          mediaEnds.push(
            clock.start +
              segments.reduce((end, segment) => Math.max(end, segment.start + segment.duration), 0),
          );
        }
        // The list slides: its first piece starts at sequence × 2 s of the broadcast.
        if (!this.localOnly && requiredTracks.has(directory.name) && segments.length) {
          const last = segments[segments.length - 1];
          publishedEnds.set(directory.name, segments[0].sequence * 2 + last.start + last.duration);
        }
        const played = this.localOnly
          ? this.state.playback!.position - this.state.playback!.offset - 8
          : -Infinity;
        const consumed = new Set(
          segments
            .filter((segment) => segment.start + segment.duration < played)
            .map((segment) => mediaStorageName(segment.uri)),
        );
        for (const name of await readdir(folder)) {
          const file = resolve(folder, name);
          const info = await stat(file).catch(() => null);
          if (!info) continue;
          const sequence = /^segment_(\d+)\./.exec(name)?.[1];
          // Age alone cannot identify garbage: an unlisted file may still be open,
          // such as the subtitle cues, untouched for minutes during a silence or pause.
          const retired =
            !retained.has(name) &&
            firstRetainedSequence !== undefined &&
            sequence !== undefined &&
            Number(sequence) < firstRetainedSequence &&
            Date.now() - info.mtimeMs > 30000;
          if (/\.(?:ts|vtt|m4s)(?:\.tmp)?$/.test(name) && (consumed.has(name) || retired)) {
            // Cleanup is best-effort. A reader/writer lock must never prevent
            // the media clock below from observing newly completed fragments.
            await rm(file, { force: true }).catch(() => {
              bytes += info.size;
            });
          } else bytes += info.size;
        }
      }
      // FFmpeg's global out_time can run ahead of playable media with sparse
      // subtitle outputs. Only completed video AND audio fragments bound local playback.
      if (this.state.generation !== generation) return;
      if (this.localOnly && this.state.playback && mediaEnds.length === requiredTracks.size) {
        const playback = this.state.playback;
        const encodedUntil = Math.min(
          playback.duration ?? Infinity,
          playback.offset + Math.min(...mediaEnds),
        );
        if (encodedUntil > playback.encodedUntil) this.progressAt = performance.now();
        this.state = { ...this.state, playback: { ...playback, encodedUntil } };
      }
      // Every video list must be there; an audio list only bounds it once FFmpeg has written it.
      if (
        !this.localOnly &&
        this.state.playback &&
        this.state.variants.every((variant) => publishedEnds.has(variant.name))
      ) {
        const playback = this.state.playback;
        this.publishedUntil = Math.max(
          this.publishedUntil,
          Math.min(
            playback.duration ?? Infinity,
            playback.offset + Math.min(...publishedEnds.values()),
          ),
        );
      }
      if (bytes > 512 * 1024 * 1024)
        this.emit('ended', {
          error: 'Se alcanzó el límite de espacio temporal. Emisión detenida.',
        });
    } catch {
      /* Concurrent segment rotation can remove a file while checking it. */
    } finally {
      this.checking = false;
    }
    if (this.state.generation !== generation) return;
    const playback = this.state.playback;
    // Start the stall grace period when the player runs short of media, rather
    // than while a paced source is waiting with a usable buffer still available.
    if (playback?.seekable && playback.encodedUntil - playback.position > 4)
      this.progressAt = performance.now();
    if (
      this.state.phase === 'live' &&
      playback &&
      playbackStalled({
        now: performance.now(),
        progressAt: this.progressAt,
        held: this.held,
        encodingEnded: this.encodingEnded,
        seekable: playback.seekable,
        position: playback.position,
        encodedUntil: playback.encodedUntil,
        after: this.plan.stallSeconds * 1000,
      })
    ) {
      // A source without a declared length leaves FFmpeg waiting after the last frame. The
      // broadcast clock stays 2 s behind what is prepared, hence the wider position margin.
      if (
        playback.seekable &&
        playback.duration &&
        playback.duration - playback.encodedUntil <= 1 &&
        playback.duration - playback.position <= 3
      ) {
        this.progressAt = performance.now();
        this.emit('ended', { error: null });
        return;
      }
      console.warn(
        'E101',
        JSON.stringify({
          event: 'playback-stalled',
          idleSeconds: Math.round((performance.now() - this.progressAt) / 1000),
          local: this.localOnly,
          position: playback.position,
          encodedUntil: playback.encodedUntil,
        }),
      );
      this.emit('ended', { error: 'La fuente dejó de enviar datos. Emisión detenida.' });
    }
  }
  /**
   * Emitir with a film: whether SHARED_LEAD seconds are published in every video list. Devices join
   * at the shared position, which only moves once that much lies ahead of it; joining earlier, they
   * played on from the start while it waited and ended up at the end of the list.
   */
  private async publishedFrom(
    output: string,
    variants: { name: string }[],
    duration: number | null,
    offset: number,
  ) {
    const wanted = Math.min(SHARED_LEAD, Math.max(0, (duration ?? Infinity) - offset - 2));
    const lengths = await Promise.all(
      variants.map(async (variant) =>
        playlistSegments(
          publicPlaylist(
            await readFile(
              resolve(output, variant.name, mediaStorageName('index.m3u8')),
              'utf8',
            ).catch(() => ''),
          ),
        ).reduce((total, segment) => total + segment.duration, 0),
      ),
    );
    if (Math.min(...lengths) < wanted) return false;
    this.publishedUntil = offset + Math.min(...lengths);
    return true;
  }
  private requiredMediaTracks() {
    const tracks = new Set(this.state.variants.map((variant) => variant.name));
    const audio = this.state.playback?.audio;
    if (audio !== null && audio !== undefined) tracks.add(`audio${audio}`);
    return tracks;
  }
  private syncHold() {
    const playback = this.state.playback;
    if (this.localOnly && playback?.seekable) {
      const target = localVodBufferSeconds(this.sourceInfo?.bitrate, this.plan);
      const ahead = playback.encodedUntil - playback.position;
      // Sparse input streams can make FFmpeg publish a large batch and enter
      // its own long readrate sleep. Suspending that sleep would extend it and
      // could starve playback later; let its native pacing drain such a batch.
      if (ahead > target + 8) {
        this.reserveHeld = false;
        this.hold(Boolean(playback.paused));
        return;
      }
      // Hysteresis lets a depleted reserve refill and then keeps it short. This
      // also bounds FFmpeg's wall-clock catch-up after a long user pause, without
      // changing the player's rate, its position, or the provider connection.
      this.reserveHeld = this.reserveHeld ? ahead > Math.max(1, target - 3) : ahead >= target + 2;
    } else if (this.frameRate && playback)
      // Above what the shared position waits for (SHARED_LEAD past the last whole piece, up to
      // a piece and a sweep behind the encoder), or both would wait for each other.
      this.reserveHeld = holdAhead(
        playback.encodedUntil - playback.position,
        this.reserveHeld,
        Math.max(2 * SHARED_LEAD, this.plan.burst),
      );
    else this.reserveHeld = false;
    this.hold(Boolean(playback?.paused) || this.reserveHeld);
  }
  private hold(value: boolean) {
    if (value === this.held || !this.child || this.encodingEnded) return;
    this.held = value;
    this.pace.reset();
    this.progressAt = performance.now();
    if (process.platform === 'win32')
      this.child.stdin.write(value ? 'pause\n' : 'resume\n', () => {});
    else this.child.kill(value ? 'SIGSTOP' : 'SIGCONT');
  }
  private measurePace(encoded: number) {
    if (this.localOnly || this.held || this.encodingEnded || this.state.phase !== 'live') return;
    this.pace.sample(performance.now(), encoded);
    const behind = encoderBehind(this.pace.rate(), Boolean(this.state.behind));
    if (behind !== Boolean(this.state.behind)) this.update({ behind });
  }
  private advanceClock() {
    const now = performance.now(),
      elapsed = (now - this.clockAt) / 1000;
    this.clockAt = now;
    const playback = this.state.playback;
    if (!playback || this.state.phase !== 'live') return;
    this.syncHold();
    if (playback.seekable && !this.localOnly && !playback.paused) {
      // Every device is sent to this position, so it waits until SHARED_LEAD seconds past it are
      // published. FFmpeg's time runs up to a piece ahead of the last whole one, and the 2 s once
      // kept from it left followers at the end of the list. A source that never closes leaves its
      // last piece unwritten, so near the end the old bound lets the broadcast finish.
      const reach = this.encodingEnded
        ? playback.encodedUntil
        : playback.duration && playback.duration - playback.encodedUntil <= 1
          ? playback.encodedUntil - 2
          : Math.min(playback.encodedUntil - 2, this.publishedUntil - SHARED_LEAD);
      const position = Math.min(
        playback.duration ?? Infinity,
        Math.max(playback.offset, reach),
        playback.position + elapsed,
      );
      this.state = {
        ...this.state,
        // It waits rather than going back when the reach is briefly behind it.
        playback: { ...playback, position: Math.max(playback.position, position) },
      };
    }
    if (
      playback.seekable &&
      this.encodingEnded &&
      !playback.paused &&
      playback.duration &&
      playback.position >= playback.duration - 0.3 &&
      !this.endTimer
    )
      this.endTimer = setTimeout(
        () => this.emit('ended', { error: null }),
        this.localOnly ? 1500 : 6000,
      );
    this.emit('state', this.state);
  }
}
