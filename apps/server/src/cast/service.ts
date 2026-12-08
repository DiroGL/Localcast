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

/** One cast session at a time. It follows the broadcast until either side ends it. */
export class CastService extends EventEmitter {
  state: CastState = { phase: 'idle', device: null, quality: 720, message: MESSAGES.idle };
  private session: Session | null = null;

  constructor(
    private readonly source: () => CastSource,
    private readonly connect: (address: string, device: CastDevice) => Promise<CastReceiver>,
    private readonly options: { retryMs?: number } = {},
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

  private watch(session: Session, client: CastReceiver) {
    const current = () => this.session === session;
    client.on('player', (status: PlayerStatus) => {
      if (!current()) return;
      // Failures of a retired playlist are expected while the broadcast changes.
      const upToDate = session.wanted === versionOf(this.source(), session.device.address);
      if (status.state === 'PLAYING') this.update('playing');
      else if (status.state === 'BUFFERING') this.update('buffering');
      else if (status.state === 'PAUSED') this.update('paused');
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
