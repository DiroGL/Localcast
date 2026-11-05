import { EventEmitter } from 'node:events';
import type {
  PrivateChannel,
  Settings,
  PlaybackControl,
} from '../../../packages/shared/src/index.js';
import {
  StreamEngine,
  idleState,
  type PlaybackOptions,
} from '../../../packages/streaming/src/engine.js';
import { FirewallBridge } from './firewall.js';

export class Coordinator extends EventEmitter {
  private revision = 0;
  private queue = Promise.resolve();
  private desired = false;
  private cleaning = false;
  private permissionReady = false;
  private selectionController: AbortController | null = null;
  private source: { channel: PrivateChannel; demo: boolean } | null = null;
  get active() {
    return this.desired;
  }
  constructor(
    readonly engine: StreamEngine,
    readonly firewall: FirewallBridge,
    readonly settings: () => Settings,
    readonly openViewers: () => Promise<void>,
    readonly closeViewers: () => Promise<void>,
    readonly testMode: boolean,
    readonly localOnly = false,
  ) {
    super();
    engine.on('state', () => this.emit('state'));
    engine.on('ended', ({ error }: { error: string | null }) => {
      if (this.desired) void this.stop(error ?? undefined);
    });
    firewall.on('state', () => {
      this.emit('state');
      if (
        !this.localOnly &&
        !this.cleaning &&
        this.desired &&
        this.permissionReady &&
        (!firewall.state.connected || (engine.state.phase === 'live' && !firewall.state.enabled))
      )
        void this.stop('Se perdió la autorización del firewall. Emisión detenida.');
    });
  }
  control(input: PlaybackControl) {
    if (!this.source || !this.desired) throw new Error('No hay contenido seleccionado.');
    if (this.engine.changePlayback(input)) return;
    const options = this.engine.control(input);
    this.select(this.source.channel, this.source.demo, options);
  }
  select(channel: PrivateChannel, demo = false, options: PlaybackOptions = {}) {
    const settings = { ...this.settings() };
    if (!this.localOnly && !this.testMode && !settings.networkAddress)
      throw new Error('Selecciona la interfaz de red en Ajustes.');
    const revision = ++this.revision;
    this.selectionController?.abort();
    const controller = new AbortController();
    this.selectionController = controller;
    this.permissionReady = false;
    this.desired = true;
    this.source = { channel, demo };
    this.engine.cancel();
    this.queue = this.queue
      .catch(() => {})
      .then(async () => {
        await this.engine.stop(true);
        if (revision !== this.revision) return;
        const { url: _url, userAgent: _agent, referer: _referer, ...safe } = channel;
        this.engine.state = {
          ...idleState(),
          phase: 'preparing',
          channel: safe,
          message: this.localOnly
            ? 'Preparando el reproductor solo en este ordenador…'
            : this.firewall.state.connected
              ? 'Preparando el acceso LAN y VPN en el puerto 3001…'
              : 'Esperando el permiso de Windows para emitir…',
        };
        this.emit('state');
        try {
          if (!this.localOnly) {
            await this.firewall.ensureConnected(controller.signal);
            if (revision !== this.revision) return;
            this.permissionReady = true;
          }
          if (!this.localOnly && !this.firewall.state.enabled) {
            this.firewall.managementLan = settings.managementLan !== false;
            await this.firewall.request('open', settings.networkAddress);
          }
          if (revision !== this.revision) return;
          await this.engine.start(channel, settings, demo, options);
          if (revision !== this.revision) return;
          if (!this.localOnly) await this.openViewers();
          else
            this.engine.state = {
              ...this.engine.state,
              message: 'Reproducción local. Sin acceso para espectadores.',
            };
          this.emit('state');
        } catch (error) {
          if (revision !== this.revision) return;
          this.desired = false;
          await this.cleanup();
          this.engine.state = {
            ...idleState(),
            phase: 'error',
            message: error instanceof Error ? error.message : 'No se pudo iniciar la emisión.',
          };
          this.emit('state');
        }
      });
  }
  async stop(message?: string) {
    const revision = ++this.revision;
    this.selectionController?.abort();
    this.permissionReady = false;
    this.desired = false;
    this.engine.cancel();
    const closing = this.closeViewers();
    this.queue = this.queue
      .catch(() => {})
      .then(async () => {
        await closing;
        await this.cleanup();
        if (message && revision === this.revision)
          this.engine.state = { ...idleState(), phase: 'error', message };
        this.emit('state');
      });
    await this.queue;
  }
  private async cleanup() {
    this.cleaning = true;
    try {
      try {
        await this.closeViewers();
      } finally {
        try {
          await this.engine.stop();
        } finally {
          if (!this.localOnly && this.firewall.state.connected)
            await this.firewall
              .request('close')
              .catch(() =>
                this.firewall.unconfirmed(
                  'Emisión detenida; retirada de la regla sin confirmar. Pulsa Emitir para volver a solicitar autorización.',
                ),
              );
        }
      }
    } catch {
      this.engine.state = {
        ...idleState(),
        phase: 'error',
        message:
          'La emisión se detuvo, pero no se pudo completar la limpieza de los archivos temporales.',
      };
    } finally {
      this.cleaning = false;
    }
  }
  async settled() {
    await this.queue;
  }
}
