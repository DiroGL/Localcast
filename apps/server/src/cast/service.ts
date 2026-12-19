import { EventEmitter } from 'node:events';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  CAST_QUALITIES,
  type CastDevice,
  type CastPhase,
  type CastState,
  type NetworkOption,
  type StreamPhase,
} from '../../../../packages/shared/src/index.js';
import { peerInNetwork } from '../network.js';
import type { PlayerStatus } from './client.js';

/** The current broadcast, as far as a cast session needs to know it. */
export interface CastSource {
  /** The administrator still wants to broadcast; false once stopped or failed for good. */
  active: boolean;
  phase: StreamPhase;
  generation: string | null;
  audio: number | null;
  title: string;
  /** Height of the best quality the broadcast offers, once it is known. */
  height?: number;
  /** Viewer server origin that this receiver can reach, if one is open. */
  baseUrl: (address: string) => string | null;
}

export function castBaseUrl(address: string, open: NetworkOption[], port: number): string | null {
  const network = open.find((n) => n.address !== address && peerInNetwork(address, n));
  return network ? `http://${network.address}:${port}` : null;
}

/** What a session needs from a television, whatever protocol it speaks. */
export interface CastReceiver {
  on(event: string, listener: (...args: any[]) => void): unknown;
  launch(): Promise<void>;
  load(url: string, title: string): Promise<void>;
  stopApp(): Promise<void>;
  close(): void;
}

interface Session {
  device: CastDevice;
  maxHeight: number;
  client: CastReceiver | null;
  /** Broadcast version requested from, and confirmed by, the receiver. */
  wanted: string | null;
  loaded: string | null;
  queue: Promise<void>;
  /** Whether this load has played; what comes before is the normal wait to start. */
  played: boolean;
  stalled: boolean;
  /** When each recent stop-and-go began. */
  stalls: number[];
  stuck: NodeJS.Timeout | null;
  /** Why the quality is not the one that was asked for. */
  note: string;
}

const versionOf = (source: CastSource, address: string) =>
  source.phase === 'live' && source.generation && source.baseUrl(address)
    ? `${source.generation}:${source.audio}`
    : null;

const MESSAGES: Record<CastPhase, string> = {
  idle: 'Sin envío al Chromecast.',
  connecting: 'Conectando con el televisor…',
  loading: 'Enviando la emisión…',
  waiting: 'Esperando la nueva señal de la emisión…',
  playing: 'Reproduciendo en el televisor.',
  buffering: 'Cargando en el televisor. Si no avanza, prueba una calidad menor.',
  paused: 'Pausado desde el televisor.',
  error: '',
};

/** The session of one television. It follows the broadcast until either side ends it. */
export class CastService extends EventEmitter {
  state: CastState = { phase: 'idle', device: null, quality: 720, message: MESSAGES.idle };
  private session: Session | null = null;

  constructor(
    private readonly source: () => CastSource,
    private readonly connect: (address: string, device: CastDevice) => Promise<CastReceiver>,
    private readonly options: {
      retryMs?: number;
      /** How much stopping means the television cannot keep up with this quality. */
      struggle?: { stalls: number; windowMs: number; stuckMs: number };
    } = {},
  ) {
    super();
  }

  get maxHeight() {
    return this.state.quality;
  }

  /** The selected receiver, and only it, may read the video across origins. */
  allows(peer: string | undefined) {
    return Boolean(this.session) && peer?.replace(/^::ffff:/, '') === this.session!.device.address;
  }

  private update(phase: CastPhase, message = MESSAGES[phase]) {
    const device = this.session?.device ?? this.state.device;
    if (
      this.state.phase === phase &&
      this.state.message === message &&
      this.state.device === device
    )
      return;
    this.state = { ...this.state, phase, message, device };
    this.emit('state');
  }

  start(device: CastDevice, maxHeight = 720) {
    if (isIP(device.address) !== 4)
      throw new Error('E801 · Escribe la dirección IPv4 del Chromecast.');
    if (!CAST_QUALITIES.includes(maxHeight))
      throw new Error('E801 · Calidad de Chromecast no válida.');
    const source = this.source();
    if (!source.active || source.phase !== 'live')
      throw new Error('E802 · Inicia una emisión antes de enviarla al Chromecast.');
    if (!source.baseUrl(device.address))
      throw new Error(
        'E801 · El Chromecast no está en una red de la emisión. Revisa su dirección y los ajustes de red.',
      );
    const previous = this.session;
    this.session = {
      device: { ...device },
      maxHeight,
      client: null,
      wanted: null,
      loaded: null,
      played: false,
      stalled: false,
      stalls: [],
      stuck: null,
      note: '',
      queue: previous ? this.release(previous) : Promise.resolve(),
    };
    this.state = { ...this.state, quality: maxHeight };
    this.update('connecting');
    this.sync();
  }

  /** Call whenever the broadcast changes. */
  sync() {
    const session = this.session;
    if (!session) return;
    const source = this.source();
    if (!source.active) {
      void this.stop('La emisión terminó. Envío al Chromecast detenido.');
      return;
    }
    const version = versionOf(source, session.device.address);
    if (!version) {
      session.wanted = null;
      if (session.loaded) this.update('waiting');
      return;
    }
    if (version === session.wanted) return;
    session.wanted = version;
    this.settle(session);
    session.queue = session.queue.then(() => this.load(session, version));
  }

  private async load(session: Session, version: string) {
    const stale = () => this.session !== session || session.wanted !== version;
    if (stale()) return;
    try {
      if (!session.client) {
        const client = await this.connect(session.device.address, session.device);
        if (this.session !== session) {
          client.close();
          return;
        }
        session.client = client;
        this.watch(session, client);
        await client.launch();
      }
      for (let attempt = 1; !stale(); attempt++) {
        const source = this.source();
        const base = source.baseUrl(session.device.address);
        if (!base) return;
        this.update('loading');
        // The query only makes the address unique per audio track; the server ignores it.
        const url = `${base}/live/${source.generation}/cast.m3u8?audio=${source.audio ?? 'none'}`;
        try {
          session.loaded = null;
          await session.client.load(url, source.title);
          if (!stale()) session.loaded = version;
          return;
        } catch (error) {
          if (attempt >= 2) throw error;
          await delay(this.options.retryMs ?? 2000);
        }
      }
    } catch (error) {
      if (!stale()) await this.end('error', (error as Error).message);
    }
  }

  /** Forgets what is known about how the current load is going. */
  private settle(session: Session) {
    if (session.stuck) clearTimeout(session.stuck);
    session.stuck = null;
    session.played = session.stalled = false;
    session.stalls = [];
  }

  /** A television that keeps stopping, or never gets going again, is given less to carry. */
  private struggle(session: Session) {
    const limits = this.options.struggle ?? { stalls: 4, windowMs: 60000, stuckMs: 15000 };
    if (!session.played || session.stalled) return;
    session.stalled = true;
    const now = Date.now();
    session.stalls = [...session.stalls.filter((at) => now - at < limits.windowMs), now];
    if (session.stalls.length >= limits.stalls) this.lower(session);
    else session.stuck = setTimeout(() => this.lower(session), limits.stuckMs);
  }

  private lower(session: Session) {
    if (this.session !== session) return;
    const current = Math.min(session.maxHeight, this.source().height ?? session.maxHeight);
    const next = [...CAST_QUALITIES].reverse().find((height) => height < current);
    this.settle(session);
    if (!next) return;
    session.maxHeight = next;
    session.note = ` Calidad bajada a ${next}p porque el televisor se paraba.`;
    this.state = { ...this.state, quality: next };
    session.wanted = null;
    this.sync();
    this.emit('state');
  }

  private watch(session: Session, client: CastReceiver) {
    const current = () => this.session === session;
    client.on('player', (status: PlayerStatus) => {
      if (!current()) return;
      // Failures of a retired playlist are expected while the broadcast changes.
      const upToDate = session.wanted === versionOf(this.source(), session.device.address);
      if (status.state === 'PLAYING') {
        if (session.stuck) clearTimeout(session.stuck);
        session.stuck = null;
        session.played = true;
        session.stalled = false;
        this.update('playing', MESSAGES.playing + session.note);
      } else if (status.state === 'BUFFERING') {
        this.update('buffering', MESSAGES.buffering + session.note);
        if (upToDate) this.struggle(session);
      } else if (status.state === 'PAUSED') this.update('paused');
      else if (status.idleReason === 'CANCELLED')
        void this.end('idle', 'El envío se detuvo desde el Chromecast.');
      else if (status.idleReason === 'ERROR' && upToDate && session.wanted)
        void this.end(
          'error',
          'E804 · El Chromecast no pudo reproducir la emisión. Prueba una calidad menor.',
        );
    });
    client.on('taken', () => {
      if (current()) void this.end('idle', 'El Chromecast cambió de contenido. Envío detenido.');
    });
    client.on('close', () => {
      if (current()) void this.end('error', 'E803 · Se perdió la conexión con el Chromecast.');
    });
  }

  private async release(session: Session) {
    const client = session.client;
    session.client = null;
    if (!client) return;
    await client.stopApp();
    client.close();
  }

  private async end(phase: 'idle' | 'error', message: string) {
    const session = this.session;
    if (!session) return;
    this.update(phase, message);
    this.settle(session);
    this.session = null;
    await this.release(session);
  }

  async stop(message = MESSAGES.idle) {
    if (this.session) await this.end('idle', message);
    else this.update('idle', message);
  }

  async close() {
    await this.stop();
  }
}

/** The same broadcast can play on several televisions at once, one session each. */
export class CastGroup extends EventEmitter {
  private readonly services = new Map<string, CastService>();

  constructor(private readonly create: () => CastService) {
    super();
  }

  /** Every television sent to since the server started, in that order. */
  get states(): CastState[] {
    return [...this.services.values()].map((service) => service.state);
  }

  start(device: CastDevice, maxHeight?: number) {
    let service = this.services.get(device.address);
    if (!service) {
      service = this.create();
      service.on('state', () => this.emit('state'));
    }
    // Throws before the television is listed.
    service.start(device, maxHeight);
    this.services.set(device.address, service);
    this.emit('state');
  }

  private receiving(peer: string | undefined) {
    return [...this.services.values()].find((service) => service.allows(peer));
  }

  allows(peer: string | undefined) {
    return Boolean(this.receiving(peer));
  }

  maxHeight(peer: string | undefined) {
    return this.receiving(peer)?.maxHeight ?? 720;
  }

  sync() {
    for (const service of this.services.values()) service.sync();
  }

  /** One television, or all of them when no address is given. */
  async stop(address?: string) {
    const chosen = address ? [this.services.get(address)] : [...this.services.values()];
    await Promise.all(chosen.map((service) => service?.stop()));
  }

  async close() {
    await this.stop();
  }
}
