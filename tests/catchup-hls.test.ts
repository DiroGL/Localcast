import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { mediaFixture } from './helpers/media-fixture.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaPaths, probe } from '../packages/streaming/src/media.js';
import { StreamEngine } from '../packages/streaming/src/engine.js';
test(
  'segmented catchup seeks without reading the preceding minute or opening parallel HTTP responses',
  { timeout: 30000 },
  async () => {
    const fixture = await mediaFixture(90, {
      width: 320,
      height: 180,
      container: 'mpegts',
      movingVideo: true,
    });
    const folder = resolve(fixture.dir, 'provider-hls');
    await mkdir(folder);
    const media = mediaPaths(resolve('.'));
    await capture(media.ffmpeg, [
      '-v',
      'error',
      '-y',
      '-i',
      fixture.file,
      '-map',
      '0:v:0',
      '-map',
      '0:a',
      '-c',
      'copy',
      '-hls_time',
      '2',
      '-hls_playlist_type',
      'vod',
      '-hls_segment_filename',
      resolve(folder, 'part_%03d.ts'),
      resolve(folder, 'archive.m3u8'),
    ]);
    let active = 0,
      maxActive = 0;
    const segments: number[] = [];
    let manifests = 0;
    const provider = createServer(async (req, res) => {
      active++;
      maxActive = Math.max(maxActive, active);
      res.on('close', () => active--);
      try {
        const name = basename(new URL(req.url!, 'http://local').pathname);
        const isManifest = name.endsWith('.m3u8');
        if (isManifest) manifests++;
        else {
          const index = /^part_(\d+)\.ts$/.exec(name);
          if (!index) {
            res.writeHead(404);
            res.end();
            return;
          }
          segments.push(Number(index[1]));
        }
        const bytes = await readFile(resolve(folder, isManifest ? 'archive.m3u8' : name));
        res.writeHead(200, {
          'Content-Type': isManifest ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
          'Content-Length': bytes.length,
        });
        res.end(bytes);
      } catch {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const start = Math.floor(Date.now() / 60000) * 60 - 7200;
    const channel = {
      id: 'segmented',
      name: 'Segmented archive',
      group: 'Test',
      kind: 'vod' as const,
      favorite: false,
      url: `http://127.0.0.1:${(provider.address() as any).port}/timeshift/u/p/2/start/157.ts`,
      catchup: { channelId: 'segmented', start, end: start + 90, timezone: 'Europe/Madrid' },
    };
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'local-hls'), true);
    try {
      const info = await probe(
        resolve('.'),
        { ...channel, url: fixture.url, catchup: undefined },
        new AbortController().signal,
      );
      const at = performance.now();
      await engine.start(
        channel,
        {
          hideAdult: false,
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 360,
          sourceMode: 'auto',
          preset: 'balanced',
        },
        false,
        { probe: info, offset: 59 },
      );
      assert.equal(engine.state.phase, 'live');
      assert.ok(performance.now() - at < 5000);
      assert.equal(maxActive, 1, 'all provider responses must be sequential');
      assert.ok(manifests >= 2);
      assert.ok(
        segments.some((index) => index >= 28),
        'load the selected minute fragment',
      );
      assert.ok(
        !segments.some((index) => index > 0 && index < 27),
        'skip preceding video instead of downloading it',
      );
    } finally {
      await engine.stop(true);
      provider.closeAllConnections();
      await new Promise<void>((done) => provider.close(() => done()));
      await fixture.close();
    }
  },
);
