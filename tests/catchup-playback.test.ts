import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { mediaFixture } from './helpers/media-fixture.js';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaPaths } from '../packages/streaming/src/media.js';

// Some archive generators advertise byte ranges like ordinary files but never
// answer a tail/binary seek. The former path exhausted 12s probing and then 45s
// preparing HLS. A timeshift URL must provide the minute; read its TS forward.
test(
  'catchup opens and seeks through a broken Range provider without E203 or losing the requested time',
  { timeout: 30000 },
  async () => {
    const fixture = await mediaFixture(90, {
      width: 320,
      height: 180,
      container: 'mpegts',
      movingVideo: true,
    });
    const size = (await stat(fixture.file)).size;
    const requests: { start: number; path: string }[] = [];
    const provider = createServer((req, res) => {
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
      const start = Number(range?.[1] ?? 0);
      requests.push({ start, path: req.url! });
      if (start > 0) return; // Intentionally hung until the client cancels.
      res.writeHead(range ? 206 : 200, {
        'Accept-Ranges': 'bytes',
        'Content-Type': 'video/mp2t',
        'Content-Length': size,
        ...(range ? { 'Content-Range': `bytes 0-${size - 1}/${size}` } : {}),
      });
      const file = createReadStream(fixture.file);
      file.pipe(res);
      res.on('close', () => file.destroy());
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;
    const start = Math.floor(Date.now() / 60000) * 60 - 7200;
    const channel = {
      id: 'archive-range',
      name: 'Synthetic archive',
      group: 'Test',
      kind: 'vod' as const,
      favorite: false,
      url: `${base}/timeshift/user/password/2/2026-11-09:10-00/157.ts`,
      catchup: { channelId: 'archive-range', start, end: start + 180, timezone: 'Europe/Madrid' },
    };
    const settings = {
      hideAdult: false,
      networkAddress: '',
      encoder: 'libx264' as const,
      maxHeight: 360,
      sourceMode: 'auto' as const,
      preset: 'balanced' as const,
    };
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), true);
    const packets = async (file: string) =>
      JSON.parse(
        await capture(mediaPaths(resolve('.')).ffprobe, [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_packets',
          '-show_data_hash',
          'sha256',
          '-of',
          'json',
          file,
        ]),
      ).packets;
    try {
      // TS uses Annex B NAL framing; normalize only the container before hashing
      // against the AVCC packets from the local fMP4 output.
      const normalized = resolve(fixture.dir, 'original.mp4.tmp');
      await capture(mediaPaths(resolve('.')).ffmpeg, [
        '-v',
        'error',
        '-y',
        '-i',
        fixture.file,
        '-map',
        '0:v:0',
        '-c:v',
        'copy',
        '-f',
        'mp4',
        normalized,
      ]);
      const original = await packets(normalized);
      let options = {};
      for (const target of [0, 35, 59, 95]) {
        if (target) {
          options = engine.control({ seek: target });
          await engine.stop(true);
        }
        const before = requests.length,
          at = performance.now();
        await engine.start(channel, settings, false, options);
        assert.equal(engine.state.phase, 'live');
        assert.equal(engine.state.playback!.offset, target);
        assert.ok(performance.now() - at < 5000, 'no extra wait for unsupported byte seeking');
        assert.ok(
          requests.length - before <= (target ? 2 : 3),
          'bounded sequential reads without repeated byte-seek retries',
        );
        assert.ok(
          requests.every((request) => request.start === 0),
          'never ask a generated archive for tail or binary byte ranges',
        );
        const list = await engine.playlist('180p/index.m3u8');
        const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(list)![1];
        const fragment = list.split(/\r?\n/).find((line) => line.endsWith('.m4s'))!;
        const sample = resolve(fixture.dir, 'served.mp4.tmp');
        await writeFile(
          sample,
          Buffer.concat(
            await Promise.all([init, fragment].map((name) => engine.localFragment(`180p/${name}`))),
          ),
        );
        const served = await packets(sample);
        const source = original.find((packet: any) => packet.data_hash === served[0].data_hash);
        assert.ok(source, 'preserve original compressed video packets');
        const sourceTime = Number(source.pts_time) - Number(original[0].pts_time);
        assert.ok(
          Math.abs(sourceTime - (target % 60)) <= 2.1,
          `requested second ${target % 60}, actual source packet ${sourceTime}`,
        );
      }
    } finally {
      await engine.stop(true);
      provider.closeAllConnections();
      await new Promise<void>((done) => provider.close(() => done()));
      await fixture.close();
    }
  },
);
