// A receiver that speaks the real CASTV2 framing over plain TCP. Only TLS is replaced.
import { createServer, createConnection, type Socket, type AddressInfo } from 'node:net';
import { encodeFrame, FrameDecoder } from '../../apps/server/src/cast/protocol.js';
import type { CastTransport } from '../../apps/server/src/cast/client.js';

const NS = 'urn:x-cast:com.google.cast.';
type Payload = Record<string, any>;

export async function fakeChromecast() {
  const received: (Payload & { namespace: string; destination: string })[] = [];
  const sockets = new Set<Socket>();
  const behaviour = { failLoads: 0, silent: false, finalState: 'PLAYING' };
  let app: Payload | null = null;
  let contentId = '';
  const send = (socket: Socket, namespace: string, source: string, payload: Payload) =>
    socket.write(
      encodeFrame({
        source,
        destination: 'sender-0',
        namespace: NS + namespace,
        payload: JSON.stringify(payload),
      }),
    );
  const receiverStatus = (requestId = 0) => ({
    type: 'RECEIVER_STATUS',
    requestId,
    status: { applications: app ? [app] : [] },
  });
  const mediaStatus = (playerState: string, requestId = 0, extra: Payload = {}) => ({
    type: 'MEDIA_STATUS',
    requestId,
    status: [{ mediaSessionId: 1, playerState, media: { contentId }, ...extra }],
  });
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    const decoder = new FrameDecoder();
    socket.on('data', (chunk) => {
      for (const message of decoder.push(chunk)) {
        const payload = JSON.parse(message.payload);
        const namespace = message.namespace.slice(NS.length);
        received.push({ ...payload, namespace, destination: message.destination });
        if (behaviour.silent) continue;
        if (namespace === 'tp.heartbeat' && payload.type === 'PING')
          send(socket, namespace, 'receiver-0', { type: 'PONG' });
        else if (namespace === 'receiver' && payload.type === 'LAUNCH') {
          app = { appId: payload.appId, sessionId: 'session-1', transportId: 'transport-1' };
          send(socket, 'receiver', 'receiver-0', receiverStatus(payload.requestId));
        } else if (namespace === 'receiver' && payload.type === 'STOP') {
          app = null;
          send(socket, 'receiver', 'receiver-0', receiverStatus(payload.requestId));
        } else if (namespace === 'media' && payload.type === 'LOAD') {
          if (behaviour.failLoads > 0) {
            behaviour.failLoads--;
            send(socket, 'media', 'transport-1', {
              type: 'LOAD_FAILED',
              requestId: payload.requestId,
            });
            continue;
          }
          contentId = payload.media.contentId;
          send(socket, 'media', 'transport-1', mediaStatus('BUFFERING', payload.requestId));
          if (behaviour.finalState !== 'BUFFERING')
            send(socket, 'media', 'transport-1', mediaStatus(behaviour.finalState));
        }
      }
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const port = (server.address() as AddressInfo).port;
  const transport: CastTransport = () =>
    new Promise((ready, reject) => {
      const socket = createConnection({ host: '127.0.0.1', port }, () => ready(socket));
      socket.once('error', reject);
    });
  return {
    received,
    behaviour,
    transport,
    loads: () => received.filter((m) => m.type === 'LOAD'),
    stops: () => received.filter((m) => m.namespace === 'receiver' && m.type === 'STOP'),
    player(state: string, extra: Payload = {}) {
      for (const socket of sockets)
        send(socket, 'media', 'transport-1', mediaStatus(state, 0, extra));
    },
    /** Another sender opens a different application on the television. */
    takeOver() {
      app = { appId: 'OTHERAPP', sessionId: 'session-2', transportId: 'transport-2' };
      for (const socket of sockets) send(socket, 'receiver', 'receiver-0', receiverStatus());
    },
    drop() {
      for (const socket of sockets) socket.destroy();
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

export async function until(check: () => boolean, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('La condición esperada no llegó a cumplirse.');
    await new Promise((ready) => setTimeout(ready, 10));
  }
}
