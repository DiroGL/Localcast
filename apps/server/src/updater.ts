import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { UpdateState } from '../../../packages/shared/src/index.js';

/** The only place an update is ever taken from: the published releases of this repository. */
export const UPDATE_REPOSITORY = 'DiroGL/Localcast';
const ASSET = 'Localcast.exe';
// The installer is about 110 MB; anything far beyond that is not it.
const MAX_BYTES = 400 * 1024 * 1024;
const HEADERS = {
  'User-Agent': 'Localcast-updater',
  'X-GitHub-Api-Version': '2022-11-28',
};

/** A plain release number such as v1.2.3. Pre-releases and anything else are not updates. */
export function parseVersion(value: unknown): [number, number, number] | null {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(String(value ?? '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}
export function isNewer(candidate: unknown, current: unknown) {
  const a = parseVersion(candidate),
    b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
/** The version of the build that is running: the packaged one, or else the project's. */
export function runningVersion(root: string) {
  for (const name of ['localcast.package.json', 'package.json']) {
    try {
      const version = JSON.parse(readFileSync(resolve(root, name), 'utf8')).version;
      if (parseVersion(version)) return String(version);
    } catch {
      /* Try the next file. */
    }
  }
  return '0.0.0';
}
// Downloads may only come from GitHub itself, over HTTPS, also after its redirects.
function fromGitHub(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'github.com' ||
        url.hostname.endsWith('.github.com') ||
        url.hostname === 'githubusercontent.com' ||
        url.hostname.endsWith('.githubusercontent.com'))
    );
  } catch {
    return false;
  }
}

interface Candidate {
  version: string;
  url: string;
  size: number;
  sha256: string;
}
export interface UpdaterOptions {
  current: string;
  /** False when running from the project or in tests: nothing is asked, nothing replaced. */
  enabled: boolean;
  /** Where the downloaded installer is kept until it is used. */
  folder: string;
  /** True while something is being broadcast or played: an update must not interrupt it. */
  busy: () => boolean;
  shutdown: () => void;
  changed?: () => void;
  request?: typeof fetch;
  /** Starts the new installer once this server has gone. */
  launch?: (file: string) => void | Promise<void>;
}

export class Updater {
  private data: UpdateState;
  private candidate: Candidate | null = null;
  private file = '';
  private running: Promise<void> | null = null;
  private request: typeof fetch;
  constructor(private options: UpdaterOptions) {
    this.request = options.request ?? fetch;
    this.data = {
      phase: options.enabled ? 'checking' : 'disabled',
      current: options.current,
      latest: null,
      notes: '',
      progress: 0,
      error: '',
      checked: !options.enabled,
    };
  }
  state(): UpdateState {
    return { ...this.data };
  }
  private set(change: Partial<UpdateState>) {
    this.data = { ...this.data, ...change };
    this.options.changed?.();
  }

  /** Looked for once, when Localcast starts. Without a network, or a newer release, nothing shows. */
  async check() {
    if (!this.options.enabled) return;
    this.running ??= this.look().finally(() => {
      this.running = null;
    });
    return this.running;
  }
  private async look() {
    // What an earlier update left behind is of no use once this one is running.
    await rm(this.options.folder, { recursive: true, force: true }).catch(() => {});
    try {
      const res = await this.request(
        `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`,
        {
          headers: { ...HEADERS, Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!res.ok) throw new Error('sin publicación');
      const release = (await res.json()) as {
        tag_name?: unknown;
        body?: unknown;
        draft?: unknown;
        prerelease?: unknown;
        assets?: {
          name?: unknown;
          size?: unknown;
          digest?: unknown;
          browser_download_url?: unknown;
        }[];
      };
      const version = parseVersion(release.tag_name)?.join('.');
      const asset = release.assets?.find((item) => item.name === ASSET);
      const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest ?? ''))?.[1];
      if (
        !version ||
        release.draft ||
        release.prerelease ||
        !isNewer(version, this.options.current)
      ) {
        this.set({ phase: 'current', checked: true });
        return;
      }
      const size = Number(asset?.size);
      const url = String(asset?.browser_download_url ?? '');
      if (!asset || !digest || !fromGitHub(url) || !(size > 0) || size > MAX_BYTES) {
        // A release without an installer that can be checked is not offered.
        this.set({ phase: 'current', checked: true });
        return;
      }
      this.candidate = { version, url, size, sha256: digest.toLowerCase() };
      this.set({
        phase: 'available',
        latest: version,
        notes: typeof release.body === 'string' ? release.body.trim().slice(0, 1000) : '',
        checked: true,
      });
    } catch {
      // Offline or nothing published: the version in use simply stays as it is.
      this.set({ phase: 'current', checked: true });
    }
  }

  /** Brings the installer from GitHub and keeps it only if it is exactly the published one. */
  async download() {
    const candidate = this.candidate;
    if (!candidate || !['available', 'error'].includes(this.data.phase))
      throw new Error('No hay ninguna actualización que descargar.');
    if (this.running) return this.running;
    this.running = this.fetchInstaller(candidate).finally(() => {
      this.running = null;
    });
    return this.running;
  }
  private async fetchInstaller(candidate: Candidate) {
    const final = resolve(this.options.folder, `Localcast-${candidate.version}.exe`);
    const part = final + '.part';
    this.set({ phase: 'downloading', progress: 0, error: '' });
    try {
      await mkdir(this.options.folder, { recursive: true });
      await rm(part, { force: true });
      const res = await this.request(candidate.url, {
        headers: { ...HEADERS, Accept: 'application/octet-stream' },
        redirect: 'follow',
        signal: AbortSignal.timeout(30 * 60 * 1000),
      });
      if (!res.ok || !res.body) throw new Error('GitHub no entregó el instalador.');
      if (res.url && !fromGitHub(res.url)) throw new Error('La descarga no procede de GitHub.');
      const announced = Number(res.headers.get('content-length') ?? candidate.size);
      if (announced !== candidate.size)
        throw new Error('El tamaño del instalador no es el publicado.');
      const hash = createHash('sha256');
      let received = 0;
      let first = true;
      let last = -1;
      const report = (percent: number) => this.set({ progress: percent });
      await pipeline(
        Readable.fromWeb(res.body as never),
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            if (first) {
              first = false;
              if (chunk[0] !== 0x4d || chunk[1] !== 0x5a)
                throw new Error('El archivo descargado no es un programa de Windows.');
            }
            received += chunk.length;
            if (received > candidate.size)
              throw new Error('El instalador es más grande que el publicado.');
            hash.update(chunk);
            const percent = Math.floor((received * 100) / candidate.size);
            if (percent !== last) {
              last = percent;
              report(percent);
            }
            yield chunk;
          }
        },
        createWriteStream(part),
      );
      if (received !== candidate.size || hash.digest('hex') !== candidate.sha256)
        throw new Error(
          'El instalador descargado no coincide con el SHA-256 publicado. Se ha descartado.',
        );
      await rename(part, final);
      this.file = final;
      this.set({ phase: 'ready', progress: 100 });
    } catch (error) {
      await rm(part, { force: true }).catch(() => {});
      this.set({
        phase: 'error',
        error:
          error instanceof Error && error.name !== 'TimeoutError' && error.name !== 'AbortError'
            ? error.message
            : 'No se pudo descargar la actualización. Inténtalo de nuevo.',
      });
    }
  }

  /** Closes this server and opens the new installer, which keeps every list and setting. */
  async install() {
    if (this.data.phase !== 'ready' || !this.file || !existsSync(this.file))
      throw new Error('La actualización no está lista para instalarse.');
    if (this.options.busy())
      throw new Error('Detén la emisión y la reproducción antes de actualizar.');
    if ((await stat(this.file)).size !== this.candidate?.size)
      throw new Error('El instalador descargado ha cambiado.');
    this.set({ phase: 'installing' });
    try {
      await (this.options.launch ?? launchAfterExit)(this.file);
    } catch (error) {
      // Closing now would leave the user with no Localcast and nothing to reopen it.
      this.set({ phase: 'ready' });
      throw error;
    }
    setTimeout(this.options.shutdown, 300).unref?.();
  }
}

/**
 * Opens the new installer once this server has gone, so that Localcast restarts and does not just
 * close. The launcher that started this server closes a Windows job around it (and around anything
 * it starts, however detached) the moment it exits, so a helper started from here would be killed
 * before it could open anything. The helper is therefore created through WMI, which makes it a
 * child of the WMI service and outside that job. It waits for this process to end, so the port and
 * the installed copy are free. Only this process's id and the path of the file it downloaded
 * itself go into it, in an encoded command, never as text a shell could read.
 */
export function launchAfterExit(file: string): Promise<void> {
  const quoted = file.replace(/'/g, "''");
  const helper =
    `try { Wait-Process -Id ${Math.trunc(process.pid)} -Timeout 90 -ErrorAction Stop } catch {}; ` +
    `Start-Sleep -Seconds 3; Start-Process -FilePath '${quoted}' -WorkingDirectory (Split-Path -LiteralPath '${quoted}')`;
  const command =
    'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden ' +
    `-EncodedCommand ${Buffer.from(helper, 'utf16le').toString('base64')}`;
  const create =
    `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${command}' }; ` +
    'if ($r.ReturnValue -ne 0) { exit 1 }';
  return new Promise((done, fail) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        Buffer.from(create, 'utf16le').toString('base64'),
      ],
      { stdio: 'ignore', windowsHide: true },
    );
    const failed = () =>
      fail(new Error('No se pudo preparar el reinicio. Abre el instalador descargado a mano.'));
    child.once('error', failed);
    child.once('exit', (code) => (code === 0 ? done() : failed()));
  });
}
