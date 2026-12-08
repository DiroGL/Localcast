import { EventEmitter } from 'node:events';
import type { KeyObject } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { adbShell } from './adb.js';

const VLC = 'org.videolan.vlc';
const SILK = 'com.amazon.cloud9';
const ASLEEP = 'E807 · El Fire TV está apagado o en reposo. Enciéndelo y vuelve a pulsar Enviar.';
const REJECTED =
  'E804 · El Fire TV no pudo abrir la emisión. Instala VLC en el Fire TV y reintenta.';

/**
 * A Fire TV has no Cast receiver, so it is told over ADB to open an app. VLC plays the playlist
 * directly; without it the Silk browser opens the viewer page and is tapped, because it will not
 * start video with sound on its own.
 * ADB reports nothing about playback: closing the app on the television is not detected.
 */
export class FireTvClient extends EventEmitter {
  private player: typeof VLC | typeof SILK | null = null;

  constructor(
    private readonly host: string,
    private readonly key: KeyObject,
    private readonly options: { port?: number; timeoutMs?: number; tapAfterMs?: number[] } = {},
  ) {
    super();
  }

  private shell(command: string) {
    return adbShell(this.host, this.key, command, this.options);
  }

  async launch() {
    // Sending must not switch a television on: a screensaver counts as on, sleep does not.
    if (/mWakefulness=(?:Asleep|Dozing)/.test(await this.shell('dumpsys power')))
      throw new Error(ASLEEP);
    const installed = await this.shell(`pm list packages ${VLC}`);
    this.player = installed.split(/\r?\n/).includes(`package:${VLC}`) ? VLC : SILK;
    await this.shell('input keyevent KEYCODE_WAKEUP');
  }

  async load(url: string, _title: string) {
    if (!this.player) throw new Error(REJECTED);
    const target = this.player === VLC ? url : `${new URL(url).origin}/ver?tv=1&solo=1`;
    // The address is built by Localcast; refuse anything that could leave the quotes.
    if (!/^http:\/\/[\w.:/?=&-]+$/.test(target)) throw new Error(REJECTED);
    const type = this.player === VLC ? ' -t video/*' : '';
    const output = await this.shell(
      `am start -a android.intent.action.VIEW -d '${target}'${type} ${this.player}`,
    );
    if (/^Error/im.test(output)) throw new Error(REJECTED);
    if (this.player === SILK) await this.tap();
    this.emit('player', { state: 'PLAYING' });
  }

  /** Presses the middle of the page once it has loaded, and again in case it was slow. */
  private async tap() {
    const size = /(\d+)x(\d+)\s*$/.exec(await this.shell('wm size'));
    const [x, y] = size ? [Number(size[1]) / 2, Number(size[2]) / 2] : [960, 540];
    for (const wait of this.options.tapAfterMs ?? [7000, 6000]) {
      await delay(wait);
      if (this.player !== SILK) return;
      await this.shell(`input tap ${Math.round(x)} ${Math.round(y)}`);
    }
  }

  async stopApp() {
    const player = this.player;
    if (!player) return;
    this.player = null;
    await this.shell(`am force-stop ${player}`).catch(() => {});
  }

  close() {
    this.player = null;
  }
}
