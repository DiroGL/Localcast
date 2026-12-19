import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, rm, stat, readFile, readdir } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { StreamState } from '../../shared/src/index.js';
import { mediaPaths } from './media.js';
import { publicPlaylist, playlistSegments } from './playlists.js';
import { redact } from './process.js';

interface Job {
  key: string;
  output: string;
  child: ChildProcessWithoutNullStreams;
  ready: Promise<void>;
  usedAt: number;
  failed: string;
  ended: boolean;
}

// Repackages already encoded, loopback-only HLS packets; never opens the original source.
export class LegacyHls {
  private job: Job | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout;
  private revision = 0;
  constructor(
    readonly root: string,
    readonly outputRoot: string,
    readonly adminOrigin: string,
    readonly state: () => StreamState,
    readonly storageRoot = root,
    /** Pieces (2 s each) a television with a basic player is given in its list. */
    readonly pieces: () => number = () => 6,
  ) {
    if (
      !resolve(outputRoot).startsWith(resolve(storageRoot) + sep) ||
      new URL(adminOrigin).hostname !== '127.0.0.1'
    )
      throw new Error(
        'La salida compatible debe permanecer dentro de la carpeta de datos y usar loopback.',
      );
    this.idle = setInterval(() => {
      if (this.job && Date.now() - this.job.usedAt > 25000) void this.stop();
    }, 5000);
    this.idle.unref();
  }
  audio() {
    const playback = this.state().playback;
    return playback?.audio ?? playback?.audioTracks[0]?.index ?? -1;
  }
  private valid(generation: string, audio: number) {
    const state = this.state();
    return state.phase === 'live' && state.generation === generation && this.audio() === audio;
  }
  async ensure(generation: string, audio: number) {
    if (!this.valid(generation, audio)) throw new Error('La emisión ha cambiado.');
    const key = `${generation}/a${audio}`;
    const revision = this.revision;
    if (this.job?.key === key && !this.job.ended) {
      this.job.usedAt = Date.now();
      await this.job.ready;
      return this.job.output;
    }
    const pending = this.queue
      .catch(() => {})
      .then(async () => {
        if (this.job?.key === key && !this.job.ended) {
          this.job.usedAt = Date.now();
          await this.job.ready;
          return this.job.output;
        }
        await this.stop(false);
        if (revision !== this.revision || !this.valid(generation, audio))
          throw new Error('La emisión ha cambiado.');
        const state = this.state();
        const variants = [...state.variants].sort((a, b) => b.height - a.height);
        const variant =
          variants.find((item) => item.height <= 720) ?? variants[variants.length - 1];
        if (!variant) throw new Error('La señal todavía no está preparada.');
        const output = resolve(this.outputRoot, generation, `a${audio}`);
        await mkdir(output, { recursive: true });
        const paths = mediaPaths(this.root);
        const input = (track: string) => [
          '-protocol_whitelist',
          'http,tcp',
          '-rw_timeout',
          '12000000',
          '-analyzeduration',
          '1000000',
          '-probesize',
          '1000000',
          '-live_start_index',
          '-2',
          '-i',
          `${this.adminOrigin}/relay/${generation}/${track}/index.m3u8`,
        ];
        const args = [
          '-hide_banner',
          '-loglevel',
          'warning',
          '-y',
          '-copyts',
          ...input(variant.name),
        ];
        if (audio >= 0) args.push(...input(`audio${audio}`));
        args.push('-map', '0:v:0');
        if (audio >= 0) args.push('-map', '1:a:0');
        args.push(
          '-c',
          'copy',
          '-max_interleave_delta',
          '500000',
          '-f',
          'hls',
          '-hls_time',
          '2',
          '-hls_list_size',
          String(Math.max(6, Math.round(this.pieces()))),
          '-hls_delete_threshold',
          '4',
          '-hls_flags',
          'delete_segments+temp_file',
          '-hls_segment_type',
          'mpegts',
          '-hls_segment_filename',
          resolve(output, 'segment_%06d.ts.tmp').replace(/\\/g, '/'),
          resolve(output, 'index.m3u8.tmp').replace(/\\/g, '/'),
        );
        const child = spawn(
          process.platform === 'win32' ? paths.host : paths.ffmpeg,
          process.platform === 'win32' ? [String(process.pid), paths.ffmpeg, ...args] : args,
          { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
        );
        const job: Job = {
          key,
          output,
          child,
          ready: Promise.resolve(),
          usedAt: Date.now(),
          failed: '',
          ended: false,
        };
        this.job = job;
        child.stdin.on('error', () => {});
        child.stdout.resume();
        child.stderr.on('data', (chunk) => {
          job.failed = (job.failed + redact(chunk.toString())).slice(-1500);
        });
        child.once('error', () => {
          job.ended = true;
          job.failed = 'No se pudo iniciar el adaptador de televisión.';
        });
        child.once('close', () => {
          job.ended = true;
        });
        job.ready = (async () => {
          const deadline = Date.now() + 25000;
          while (Date.now() < deadline) {
            if (this.job !== job || !this.valid(generation, audio))
              throw new Error('La emisión ha cambiado.');
            const info = await stat(resolve(output, 'index.m3u8.tmp')).catch(() => null);
            if (info?.size) {
              const list = publicPlaylist(
                await readFile(resolve(output, 'index.m3u8.tmp'), 'utf8'),
              );
              const count = playlistSegments(list).length;
              if (count > 0) return;
            }
            if (job.ended)
              throw new Error(`No se pudo preparar la salida LG. ${job.failed.slice(-500)}`);
            await delay(150);
          }
          throw new Error(`La salida LG no produjo vídeo a tiempo. ${job.failed.slice(-500)}`);
        })();
        try {
          await job.ready;
        } catch (error) {
          await this.stop();
          throw error;
        }
        return output;
      });
    this.queue = pending;
    return pending;
  }
  async playlist(generation: string, audio: number) {
    const output = await this.ensure(generation, audio);
    return publicPlaylist(await readFile(resolve(output, 'index.m3u8.tmp'), 'utf8'));
  }
  async clearOutput() {
    await mkdir(this.outputRoot, { recursive: true });
    for (const entry of await readdir(this.outputRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && /^[0-9a-f-]{36}$/.test(entry.name))
        await rm(resolve(this.outputRoot, entry.name), {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 100,
        });
    }
  }
  async stop(invalidate = true) {
    if (invalidate) this.revision++;
    const job = this.job;
    this.job = null;
    if (!job) return;
    if (!job.ended)
      await new Promise<void>((done) => {
        const kill = setTimeout(() => job.child.kill(), 1500);
        const deadline = setTimeout(done, 3000);
        job.child.once('close', () => {
          clearTimeout(kill);
          clearTimeout(deadline);
          done();
        });
        job.child.stdin.write('q\n', () => {});
      });
    if (!resolve(job.output).startsWith(resolve(this.outputRoot) + sep))
      throw new Error('Ruta temporal de televisión no válida.');
    await rm(job.output, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(
      () => {},
    );
  }
  async close() {
    clearInterval(this.idle);
    await this.stop();
  }
}
