import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaPaths } from '../packages/streaming/src/media.js';
import { mediaFixture } from './helpers/media-fixture.js';

const settings = {
  hideAdult: false,
  networkAddress: '',
  encoder: 'libx264' as const,
  maxHeight: 360,
  sourceMode: 'auto' as const,
  preset: 'balanced' as const,
};
const numbers = (list: string) =>
  [...list.matchAll(/^segment_(\d+)\./gm)].map((match) => Number(match[1]));

for (const local of [false, true])
  test(
    `${local ? 'local' : 'broadcast'} subtitles follow the video segments as soon as they exist`,
    { timeout: 60000 },
    async () => {
      // A line every 12 s: each one must be served before the next one is read.
      const fixture = await mediaFixture(40, { width: 320, height: 180, subtitleInterval: 12 });
      const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), local);
      try {
        await engine.start(
          {
            id: 'subtitle-timing',
            name: 'Synthetic subtitle timing',
            group: 'Test',
            favorite: false,
            kind: 'vod',
            url: fixture.url,
          },
          settings,
          false,
          { subtitle: 3 },
        );
        let video = '';
        for (let i = 0; i < 200 && !numbers(video).includes(6); i++) {
          await delay(100);
          video = await engine.playlist('180p/index.m3u8');
        }
        const list = await engine.playlist('sub3/index.m3u8');
        video = await engine.playlist('180p/index.m3u8');
        assert.ok(numbers(list).includes(6), `subtitles lag behind the video:\n${list}`);
        // Both lists are read while the encoder writes, so only their common part is compared.
        const shared = numbers(list).filter((number) => numbers(video).includes(number));
        assert.ok(shared.length >= 3, `different numbering:\n${list}\n${video}`);

        const cue = await engine.subtitleSegment('sub3/segment_000006.vtt');
        assert.match(cue, /^WEBVTT\n/);
        // Local cues keep the hours and follow the copied video within a frame.
        assert.match(cue, /00:1[12]\.\d{3} --> (00:)?00:1[34]\.\d{3}\nSubtítulos de prueba 2/);
        assert.doesNotMatch(cue, /prueba 1\b/);
        assert.doesNotMatch(await engine.subtitleSegment('sub3/segment_000004.vtt'), /-->/);

        if (!local) {
          const first = numbers(video)[0];
          const pts = Number.parseFloat(
            await capture(mediaPaths(resolve('.')).ffprobe, [
              '-v',
              'error',
              '-select_streams',
              'v',
              '-show_entries',
              'packet=pts_time',
              '-read_intervals',
              '%+#1',
              '-of',
              'csv=p=0',
              resolve(
                fixture.dir,
                'hls',
                engine.state.generation!,
                `180p/segment_${String(first).padStart(6, '0')}.ts.tmp`,
              ),
            ]),
          );
          const map = Number(/X-TIMESTAMP-MAP=MPEGTS:(\d+),LOCAL:00:00:00\.000/.exec(cue)?.[1]);
          assert.ok(
            Math.abs(map / 90000 - (pts - first * 2)) < 0.05,
            `cue clock ${map / 90000}s does not match the video clock ${pts - first * 2}s`,
          );
        }
      } finally {
        await engine.stop();
        await fixture.close();
      }
    },
  );
