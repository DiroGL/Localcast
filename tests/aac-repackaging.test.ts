import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaPaths } from '../packages/streaming/src/media.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaFixture } from './helpers/media-fixture.js';

function adtsPayloadHashes(bytes: Buffer) {
  const hashes: string[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    assert.equal(bytes[offset], 0xff);
    assert.equal(bytes[offset + 1] & 0xf0, 0xf0);
    const headerSize = bytes[offset + 1] & 1 ? 7 : 9;
    const size =
      ((bytes[offset + 3] & 3) << 11) | (bytes[offset + 4] << 3) | (bytes[offset + 5] >> 5);
    assert.ok(size > headerSize && offset + size <= bytes.length);
    hashes.push(
      'SHA256:' +
        createHash('sha256')
          .update(bytes.subarray(offset + headerSize, offset + size))
          .digest('hex'),
    );
    offset += size;
  }
  return hashes;
}

for (const container of ['mpegts', 'matroska'] as const) {
  test(
    `source-quality ${container} AAC remuxes to fragmented MP4 with both original encoded audio tracks intact`,
    { timeout: 60000 },
    async () => {
      const fixture = await mediaFixture(12, { width: 320, height: 180, container });
      const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'local'), true);
      const paths = mediaPaths(resolve('.'));
      try {
        await engine.start(
          {
            id: 'aac-fixture',
            name: 'AAC sintético',
            group: 'Prueba',
            favorite: false,
            kind: 'vod',
            url: fixture.url,
          },
          {
            hideAdult: false,
            networkAddress: '',
            encoder: 'libx264',
            maxHeight: 360,
            sourceMode: 'auto',
            preset: 'balanced',
          },
          false,
          { paused: true },
        );
        assert.equal(engine.state.phase, 'live');
        assert.equal(engine.state.encoder, 'copy');
        assert.equal(engine.state.variants[0].height, 180);
        for (const [ordinal, track] of ['audio1', 'audio2'].entries()) {
          const elementary = resolve(fixture.dir, `${track}.aac.tmp`);
          await capture(paths.ffmpeg, [
            '-v',
            'error',
            '-y',
            '-i',
            fixture.file,
            '-map',
            `0:a:${ordinal}`,
            '-c:a',
            'copy',
            '-f',
            'adts',
            elementary,
          ]);
          const original = adtsPayloadHashes(await readFile(elementary));
          const playlist = await engine.playlist(`${track}/index.m3u8`, true);
          const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(playlist)![1];
          const segment = playlist.split(/\r?\n/).find((line) => line.endsWith('.m4s'))!;
          assert.ok(segment, 'audio must have a readable fragment');
          const sample = resolve(fixture.dir, `${track}.mp4.tmp`);
          await writeFile(
            sample,
            Buffer.concat(
              await Promise.all(
                [init, segment].map((name) => engine.localFragment(`${track}/${name}`)),
              ),
            ),
          );
          const inspected = JSON.parse(
            await capture(paths.ffprobe, [
              '-v',
              'error',
              '-select_streams',
              'a:0',
              '-show_packets',
              '-show_streams',
              '-show_data_hash',
              'sha256',
              '-of',
              'json',
              sample,
            ]),
          );
          assert.equal(inspected.streams[0].codec_name, 'aac');
          assert.ok(inspected.packets.length > 20, 'the fragment must contain playable audio');
          assert.deepEqual(
            inspected.packets.map((packet: { data_hash: string }) => packet.data_hash),
            original.slice(0, inspected.packets.length),
            'only ADTS headers may change: encoded AAC frames must not be recompressed',
          );
        }
      } finally {
        await engine.stop();
        await fixture.close();
      }
    },
  );
}
