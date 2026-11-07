import { EventEmitter } from 'node:events';
import { createConnection, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { FirewallState } from '../../../packages/shared/src/index.js';

interface Reply extends FirewallState {
  id: string;
  ok: boolean;
  ownerPid: number;
}
export class FirewallBridge extends EventEmitter {
  state: FirewallState = {
    connected: false,
    enabled: false,
    verified: false,
    message: 'Puerto de emisión cerrado. El permiso de Windows se solicitará al pulsar Emitir.',
  };
  managementLan = true;
  private socket: Socket | null = null;
  private nextId = 1;
  private pending = new Map<
    string,
    { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private connecting = false;
  private connectingSocket: Socket | null = null;
  private buffer = '';
  private authorization: Promise<void> | null = null;
  private readonly launchController = new AbortController();
  constructor(
    readonly session: string | undefined,
    readonly testMode = false,
    private readonly launchHelper?: (signal: AbortSignal) => Promise<void>,
  ) {
    super();
  }
  private update(state: FirewallState) {
    this.state = state;
    this.emit('state', state);
  }
  unconfirmed(message: string) {
    this.update({ ...this.state, verified: false, message });
  }
  async ensureConnected(signal?: AbortSignal) {
    if (this.closed) throw new Error('La aplicación se está cerrando.');
    signal?.throwIfAborted();
    if (this.state.connected) return;
    if (!this.authorization) {
      this.authorization = this.authorize().finally(() => {
        this.authorization = null;
      });
    }
    let cancel: (() => void) | undefined;
    try {
      await Promise.race([
        this.authorization,
        new Promise<never>((_resolve, reject) => {
          cancel = () => reject(new Error('Solicitud de emisión cancelada.'));
          signal?.addEventListener('abort', cancel, { once: true });
          if (signal?.aborted) cancel();
        }),
      ]);
    } finally {
      if (cancel) signal?.removeEventListener('abort', cancel);
    }
  }
  private async authorize() {
    this.update({
      ...this.state,
      message: 'Acepta el aviso de Windows para compartir la emisión. El puerto sigue cerrado.',
    });
    try {
      if (!this.launchHelper || !this.session)
        throw new Error('No se puede iniciar el auxiliar de emisión en esta sesión.');
      await this.launchHelper(this.launchController.signal);
      const deadline = Date.now() + 30000;
      while (!this.state.connected) {
        if (Date.now() >= deadline)
          throw new Error('El auxiliar no respondió. Pulsa Emitir para volver a intentarlo.');
        this.connect();
        await delay(100, undefined, { signal: this.launchController.signal });
      }
    } catch (error) {
      if (!this.closed)
        this.update({
          ...this.state,
          message: describeError(
            error instanceof Error ? error : 'No se pudo autorizar la emisión.',
          ),
        });
      throw error;
    }
  }
  start() {
    if (this.testMode) {
      this.update({
        connected: true,
        enabled: false,
        verified: true,
        message: 'Prueba local: el firewall no se modifica.',
      });
      return;
    }
    if (!this.session) return;
    this.connect();
    this.timer = setInterval(() => {
      if (!this.socket) this.connect();
      else if (this.pending.size === 0)
        void this.request('status').catch(() => this.socket?.destroy());
    }, 3000);
    this.timer.unref();
  }
  private connect() {
    if (this.closed || this.connecting || this.socket || !this.session) return;
    this.connecting = true;
    const socket = createConnection(`\\\\.\\pipe\\Localcast-${this.session}`);
    this.connectingSocket = socket;
    socket.setTimeout(5000);
    socket.on('connect', () => {
      this.connectingSocket = null;
      if (this.closed) {
        socket.destroy();
        return;
      }
      socket.setTimeout(0);
      this.socket = socket;
      this.connecting = false;
      this.buffer = '';
      void this.request('status').catch(() => socket.destroy());
    });
    socket.on('timeout', () => socket.destroy());
    socket.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      if (this.buffer.length > 65536) {
        socket.destroy();
        return;
      }
      let newline: number;
      while ((newline = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, newline).replace(/\r$/, '');
        this.buffer = this.buffer.slice(newline + 1);
        try {
          const reply = JSON.parse(line) as Reply;
          if (
            reply.ownerPid !== process.pid ||
            typeof reply.connected !== 'boolean' ||
            typeof reply.enabled !== 'boolean'
          ) {
            socket.destroy();
            return;
          }
          const item = this.pending.get(String(reply.id));
          if (!item) continue;
          clearTimeout(item.timer);
          this.pending.delete(String(reply.id));
          this.update({
            connected: true,
            enabled: reply.enabled,
            verified: reply.verified,
            message: reply.message,
            ...(reply.network ? { network: reply.network } : {}),
            ...(Array.isArray(reply.networks) ? { networks: reply.networks } : {}),
          });
          if (reply.ok) item.resolve(reply);
          else item.reject(new Error(reply.message));
        } catch {
          socket.destroy();
        }
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (this.connectingSocket === socket) this.connectingSocket = null;
      this.connecting = false;
      if (this.socket === socket) this.socket = null;
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('Se ha perdido el auxiliar del firewall.'));
      }
      this.pending.clear();
      if (this.state.connected)
        this.update({
          connected: false,
          enabled: this.state.enabled,
          verified: false,
          message:
            'Auxiliar desconectado. Acceso de emisión detenido; limpieza del firewall sin confirmar.',
        });
    });
  }
  async request(
    action: 'open' | 'close' | 'status' | 'shutdown',
    address?: string,
  ): Promise<Reply> {
    if (this.testMode) {
      this.update({
        connected: true,
        enabled: action === 'open' ? true : action === 'status' ? this.state.enabled : false,
        verified: true,
        message: 'Prueba local: no se ha modificado el firewall.',
      });
      return { ...this.state, id: '0', ownerPid: process.pid, ok: true };
    }
    if (!this.socket)
      throw new Error('El auxiliar no está conectado. Pulsa Emitir y acepta el aviso de Windows.');
    const id = String(this.nextId++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(id);
          reject(new Error('El auxiliar del firewall no respondió a tiempo.'));
        },
        action === 'open' ? 45000 : 15000,
      );
      this.pending.set(id, { resolve, reject, timer });
      this.socket!.write(
        JSON.stringify({
          id,
          action,
          managementLan: this.managementLan,
          ...(address ? { address } : {}),
        }) + '\n',
      );
    });
  }
  async close() {
    this.closed = true;
    this.launchController.abort();
    this.connectingSocket?.destroy();
    if (this.timer) clearInterval(this.timer);
    if (this.socket) await this.request('shutdown').catch(() => {});
    this.socket?.destroy();
  }
}
import { describeError } from '../../../packages/shared/src/errors.js';
