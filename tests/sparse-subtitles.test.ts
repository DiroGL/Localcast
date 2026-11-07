import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { mediaFixture } from './helpers/media-fixture.js';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { playlistSegments } from '../packages/streaming/src/playlists.js';

test(
  'sparse subtitles must not make healthy video look stalled',
  { timeout: 120000 },
  async (t) => {
    const fixture = await mediaFixture(120, {
      subtitleInterval: 60,
      audioCodec: 'eac3',
      width: 320,
      height: 180,
    });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), true);
    const ended: unknown[] = [];
    engine.on('ended', (event) => ended.push(event));
    try {
      await engine.start(
        {
          id: 'sparse',
          name: 'Synthetic sparse subtitles',
          group: 'Test',
          favorite: false,
          kind: 'vod',
          url: fixture.url,
        },
        {
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 480,
          sourceMode: 'auto',
          preset: 'balanced',
        },
      );
      const generation = engine.state.generation!;
      let position = 0;
      for (let i = 0; i < 20; i++) {
        await delay(4000);
        position = Math.min(position + 4, engine.state.playback!.encodedUntil);
        engine.reportLocal(generation, position, false);
        if (i === 2) {
          engine.reportLocal(generation, position, true);
          await delay(5000);
          engine.reportLocal(generation, position, false);
        }
        const segments = playlistSegments(await engine.playlist('180p/index.m3u8'));
        const videoEnd = segments.reduce(
          (end, segment) => Math.max(end, segment.start + segment.duration),
          0,
        );
        t.diagnostic(
          JSON.stringify({
            elapsed: (i + 1) * 4,
            reported: engine.state.playback?.encodedUntil,
            videoEnd,
            ended,
          }),
        );
        assert.deepEqual(
          ended,
          [],
          'completed video is still advancing, so the source is not stalled',
        );
        assert.ok(
          engine.state.playback!.encodedUntil <= videoEnd + 0.1,
          'subtitle timestamps must not inflate the playable video buffer',
        );
      }
      assert.ok(
        engine.state.playback!.encodedUntil > 65,
        'video must continue after the sparse subtitle gap',
      );
      assert.equal(engine.state.generation, generation);
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);
