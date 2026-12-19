import { EventEmitter } from 'node:events';
import { connect as tlsConnect } from 'node:tls';
import type { Duplex } from 'node:stream';
import { encodeFrame, FrameDecoder, type CastMessage } from './protocol.js';

export const CAST_PORT = 8009;
/** Google's Default Media Receiver: no registration or custom receiver page is needed. */
const MEDIA_RECEIVER = 'CC1AD845';
const NS = {
  connection: 'urn:x-cast:com.google.cast.tp.connection',
  heartbeat: 'urn:x-cast:com.google.cast.tp.heartbeat',
  receiver: 'urn:x-cast:com.google.cast.receiver',
  media: 'urn:x-cast:com.google.cast.media',
};
const UNREACHABLE =
  'E803 · El Chromecast no responde. Comprueba que está encendido y en la misma red.';
const REJECTED = 'E804 · El Chromecast no pudo reproducir la emisión. Prueba una calidad menor.';

export type CastTransport = (host: string, port: number, signal: AbortSignal) => Promise<Duplex>;

export const tlsTransport: CastTransport = (host, port, signal) =>
  new Promise((ready, reject) => {
    // Cast devices present a per-device certificate that no public authority signs.
    // Callers restrict `host` to an address inside a network selected for the broadcast.
    const socket = tlsConnect({ host, port, rejectUnauthorized: false });
    const abort = () => socket.destroy(new Error(UNREACHABLE));
    signal.addEventListener('abort', abort, { once: true });
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      signal.removeEventListener('abort', abort);
      socket.off('error', reject);
      ready(socket);
    });
  });

/** `player` event payload, as reported by the receiver. */
export interface PlayerStatus {
  state: string;
  idleReason?: string;
}
type Payload = Record<string, any>;
interface Waiter {
  match: (namespace: string, payload: Payload) => boolean;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** One connection to one receiver. Emits `player`, `taken` and `close` (connection lost). */
export class CastClient extends EventEmitter {
  private requestId = 0;
  private sessionId: string | null = null;
  private transportId: string | null = null;
  private contentId = '';
  private loading = false;
  private disposed = false;
  private lastReceived = Date.now();
  private readonly decoder = new FrameDecoder();
  private readonly waiters = new Set<Waiter>();
  private readonly heartbeat: NodeJS.Timeout;

  private constructor(
    private readonly socket: Duplex,
    private readonly timeoutMs: number,
    heartbeatMs: number,
  ) {
    super();
    socket.on('data', (chunk: Buffer) => {
      try {
        for (const message of this.decoder.push(chunk)) this.receive(message);
      } catch {
        socket.destroy();
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => this.lost());
    this.heartbeat = setInterval(() => {
      if (Date.now() - this.lastReceived > heartbeatMs * 5) socket.destroy();
      else this.send(NS.heartbeat, 'receiver-0', { type: 'PING' });
    }, heartbeatMs);
    this.heartbeat.unref();
    this.send(NS.connection, 'receiver-0', { type: 'CONNECT' });
  }

  static async connect(
    host: string,
    port = CAST_PORT,
    transport: CastTransport = tlsTransport,
    { timeoutMs = 15000, heartbeatMs = 5000, connectMs = 5000 } = {},
  ) {
    let socket: Duplex;
    try {
      // A television that is off does not answer at all, so there is no point in waiting long.
      socket = await transport(host, port, AbortSignal.timeout(Math.min(timeoutMs, connectMs)));
    } catch {
      throw new Error(UNREACHABLE);
    }
    return new CastClient(socket, timeoutMs, heartbeatMs);
  }

  private send(namespace: string, destination: string, payload: Payload) {
    if (this.disposed || this.socket.destroyed) return;
    this.socket.write(
      encodeFrame({
        source: 'sender-0',
        destination,
        namespace,
        payload: JSON.stringify(payload),
      }),
    );
  }

  private wait(match: Waiter['match'], failure = UNREACHABLE) {
    return new Promise<void>((resolve, reject) => {
      if (this.disposed || this.socket.destroyed) {
        reject(new Error(UNREACHABLE));
        return;
      }
      const timer = setTimeout(() => waiter.reject(new Error(failure)), this.timeoutMs);
      const finish = () => {
        clearTimeout(timer);
        this.waiters.delete(waiter);
      };
      const waiter: Waiter = {
        match,
        resolve: () => {
          finish();
          resolve();
        },
        reject: (error) => {
          finish();
          reject(error);
        },
      };
      this.waiters.add(waiter);
    });
  }

  private receive(message: CastMessage) {
    this.lastReceived = Date.now();
    const payload = JSON.parse(message.payload) as Payload;
    if (message.namespace === NS.heartbeat) {
      if (payload.type === 'PING') this.send(NS.heartbeat, message.source, { type: 'PONG' });
      return;
    }
    if (message.namespace === NS.connection) {
      if (payload.type === 'CLOSE' && message.source === this.transportId) this.appLost();
      return;
    }
    if (message.namespace === NS.receiver && payload.type === 'RECEIVER_STATUS') {
      const apps: Payload[] = payload.status?.applications ?? [];
      if (this.sessionId && !apps.some((app) => app.sessionId === this.sessionId)) this.appLost();
    }
    for (const waiter of [...this.waiters]) {
      try {
        if (waiter.match(message.namespace, payload)) waiter.resolve();
      } catch (error) {
        waiter.reject(error as Error);
      }
    }
    if (message.namespace === NS.media && payload.type === 'MEDIA_STATUS') this.media(payload);
  }

  private media(payload: Payload) {
    for (const status of (payload.status ?? []) as Payload[]) {
      const content: string | undefined = status.media?.contentId;
      if (content && content !== this.contentId) {
        // While loading, the previous item still reports its own interruption.
        if (!this.loading && this.contentId) this.appLost();
        continue;
      }
      if (this.loading && !content) continue;
      this.emit('player', {
        state: String(status.playerState ?? 'IDLE'),
        idleReason: status.idleReason,
      } satisfies PlayerStatus);
    }
  }

  private appLost() {
    if (!this.sessionId) return;
    this.sessionId = null;
    this.transportId = null;
    this.emit('taken');
  }

  async launch() {
    const requestId = ++this.requestId;
    const started = this.wait((namespace, payload) => {
      if (namespace !== NS.receiver) return false;
      if (payload.type === 'LAUNCH_ERROR') throw new Error(REJECTED);
      const app = payload.status?.applications?.find(
        (item: Payload) => item.appId === MEDIA_RECEIVER && item.transportId,
      );
      if (!app) return false;
      this.sessionId = String(app.sessionId);
      this.transportId = String(app.transportId);
      return true;
    });
    this.send(NS.receiver, 'receiver-0', { type: 'LAUNCH', appId: MEDIA_RECEIVER, requestId });
    await started;
    this.send(NS.connection, this.transportId!, { type: 'CONNECT' });
  }

  async load(url: string, title: string) {
    if (!this.transportId) throw new Error(REJECTED);
    const requestId = ++this.requestId;
    this.contentId = url;
    this.loading = true;
    const loaded = this.wait((namespace, payload) => {
      if (namespace !== NS.media || payload.requestId !== requestId) return false;
      if (payload.type !== 'MEDIA_STATUS') throw new Error(REJECTED);
      this.loading = false;
      return true;
    }, REJECTED);
    this.send(NS.media, this.transportId, {
      type: 'LOAD',
      requestId,
      sessionId: this.sessionId,
      autoplay: true,
      media: {
        contentId: url,
        contentType: 'application/x-mpegURL',
        streamType: 'LIVE',
        metadata: { metadataType: 0, title },
      },
    });
    try {
      await loaded;
    } finally {
      this.loading = false;
    }
  }

  /** Closes only the receiver application started by this connection. */
  async stopApp() {
    const sessionId = this.sessionId;
    if (!sessionId) return;
    this.sessionId = null;
    this.transportId = null;
    const requestId = ++this.requestId;
    const stopped = this.wait(
      (namespace, payload) => namespace === NS.receiver && payload.requestId === requestId,
    );
    this.send(NS.receiver, 'receiver-0', { type: 'STOP', sessionId, requestId });
    await stopped.catch(() => {});
  }

  private lost() {
    clearInterval(this.heartbeat);
    for (const waiter of [...this.waiters]) waiter.reject(new Error(UNREACHABLE));
    if (this.disposed) return;
    this.disposed = true;
    this.emit('close');
  }

  close() {
    this.disposed = true;
    this.socket.destroy();
  }
}
