import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaPaths } from '../packages/streaming/src/media.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaFixture } from './helpers/media-fixture.js';

test(
  'local output keeps original video packets, resolution and frame rate above the broadcast limit',
  { timeout: 60000 },
  async () => {
    const fixture = await mediaFixture(24, {
      width: 1280,
      height: 720,
      fps: 30,
      keyframeSeconds: 3,
    });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'local'), true);
    try {
      await engine.start(
        {
          id: 'source',
          name: 'Fuente sintética',
          group: 'Prueba',
          favorite: false,
          kind: 'vod',
          url: fixture.url,
        },
        {
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 360,
          sourceMode: 'auto',
          preset: 'balanced',
        },
      );
      assert.equal(engine.state.encoder, 'copy');
      assert.equal(engine.state.variants.length, 1);
      assert.equal(engine.state.variants[0].height, 720);
      assert.match(await engine.playlist('master.m3u8'), /#EXT-X-STREAM-INF:/);
      const list = await engine.playlist('720p/index.m3u8', true);
      assert.match(list, /#EXT-X-PLAYLIST-TYPE:EVENT/);
      assert.ok(!list.includes('.tmp'));
      const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(list)![1];
      const fragment = list.split(/\r?\n/).find((line) => line.endsWith('.m4s'))!;
      const folder = resolve(fixture.dir, 'local', engine.state.generation!, '720p');
      const sample = resolve(fixture.dir, 'sample.mp4.tmp');
      await writeFile(
        sample,
        Buffer.concat(
          await Promise.all(
            [init, fragment].map((name) => readFile(resolve(folder, name + '.tmp'))),
          ),
        ),
      );
      const inspect = async (file: string) =>
        JSON.parse(
          await capture(mediaPaths(resolve('.')).ffprobe, [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-read_intervals',
            '%+#30',
            '-show_packets',
            '-show_streams',
            '-show_data_hash',
            'sha256',
            '-of',
            'json',
            file,
          ]),
        );
      const [original, output] = await Promise.all([
        inspect(resolve(fixture.dir, 'fixture.mkv.tmp')),
        inspect(sample),
      ]);
      assert.equal(output.streams[0].width, 1280);
      assert.equal(output.streams[0].height, 720);
      assert.equal(output.streams[0].r_frame_rate, '30/1');
      const hashes = (data: any) => data.packets.map((packet: any) => packet.data_hash);
      assert.equal(output.packets.length, 30);
      assert.deepEqual(
        hashes(output),
        hashes(original),
        'compressed video packets must be identical to the source',
      );
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);

test(
  'served MP4 clocks retain AC3 conversion delays and original video packets without relying on edit lists',
  { timeout: 60000 },
  async () => {
    const fixture = await mediaFixture(18, { audioCodec: 'eac3', bFrames: 2, keyframeSeconds: 3 });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'local'), true);
    try {
      await engine.start(
        {
          id: 'clock',
          name: 'Reloj de prueba',
          group: 'Prueba',
          favorite: false,
          kind: 'vod',
          url: fixture.url,
        },
        {
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 360,
          sourceMode: 'auto',
          preset: 'balanced',
        },
        false,
        { offset: 5, paused: true },
      );
      const deltas: number[] = [];
      for (const track of ['480p', 'audio1', 'audio2']) {
        const folder = resolve(fixture.dir, 'local', engine.state.generation!, track);
        const list = await readFile(resolve(folder, 'index.m3u8.tmp'), 'utf8');
        const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(list)![1];
        const fragment = list.split(/\r?\n/).find((line) => line.endsWith('.m4s.tmp'))!;
        const raw = resolve(fixture.dir, `${track}-raw.mp4.tmp`);
        const served = resolve(fixture.dir, `${track}-served.mp4.tmp`);
        await writeFile(
          raw,
          Buffer.concat(
            await Promise.all([init, fragment].map((file) => readFile(resolve(folder, file)))),
          ),
        );
        await writeFile(
          served,
          Buffer.concat(
            await Promise.all(
              [init, fragment].map((file) =>
                engine.localFragment(`${track}/${file.replace(/\.tmp$/, '')}`),
              ),
            ),
          ),
        );
        const inspect = async (file: string) =>
          JSON.parse(
            await capture(mediaPaths(resolve('.')).ffprobe, [
              '-v',
              'error',
              '-show_packets',
              '-show_data_hash',
              'sha256',
              '-of',
              'json',
              file,
            ]),
          );
        const [before, after] = await Promise.all([inspect(raw), inspect(served)]);
        deltas.push(Number(after.packets[0].dts_time) - Number(before.packets[0].dts_time));
        assert.deepEqual(
          after.packets.map((packet: any) => packet.data_hash),
          before.packets.map((packet: any) => packet.data_hash),
          'retiming must not alter encoded video or audio samples',
        );
        assert.match(
          await engine.playlist(`${track}/index.m3u8`, true),
          /#EXT-X-PROGRAM-DATE-TIME:/,
        );
      }
      assert.ok(
        Math.max(...deltas) - Math.min(...deltas) < 0.001,
        `all tracks must retain the same origin: ${deltas}`,
      );
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);
