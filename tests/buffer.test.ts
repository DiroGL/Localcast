import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaFixture } from './helpers/media-fixture.js';
import { addSubtitleGroups, playlistSegments } from '../packages/streaming/src/playlists.js';
import {
  localVodBufferSeconds,
  serverPlan,
  SHARED_LEAD,
} from '../packages/shared/src/playback-buffer.js';

test(
  'local and shared VOD pace a short reserve and pause reception without reopening the source',
  { timeout: 120000 },
  async () => {
    const fixture = await mediaFixture(60);
    let engine: StreamEngine | undefined;
    let clock: NodeJS.Timeout | undefined;
    try {
      for (const local of [true, false]) {
        engine = new StreamEngine(
          resolve('.'),
          resolve(fixture.dir, local ? 'local' : 'shared'),
          local,
        );
        const ended: unknown[] = [];
        engine.on('ended', (event) => ended.push(event));
        await engine.start(
          {
            id: 'buffer',
            name: 'Búfer de prueba',
            group: 'Pruebas',
            favorite: false,
            kind: 'vod',
            url: fixture.url,
          },
          {
            networkAddress: '',
            encoder: 'libx264',
            maxHeight: 480,
            sourceMode: 'auto',
            preset: 'quality',
          },
          false,
          { paused: true },
        );
        // Let the first maintenance tick account for fragments already committed
        // before FFmpeg acknowledged the immediate startup pause.
        await delay(2200);
        let head = engine.state.playback!.encodedUntil;
        const plan = serverPlan(undefined);
        const reserve = local
          ? localVodBufferSeconds(engine.state.variants[0].bitrate, plan)
          : plan.burst;
        assert.ok(head <= reserve + 4, `only the short startup reserve is prepared: ${head}`);
        await delay(32000);
        assert.deepEqual(ended, [], 'a pause longer than the stall timeout must not stop playback');
        assert.equal(engine.state.phase, 'live');
        assert.equal(engine.state.playback!.encodedUntil, head);
        const generation = engine.state.generation!;
        const requests = fixture.requests();
        const pause = (paused: boolean) =>
          local
            ? engine!.reportLocal(generation, engine!.state.playback!.position, paused)
            : engine!.changePlayback({ paused });
        // Local playback has no autonomous server clock. Report real consumption
        // like the browser, so a full reserve is allowed to be replenished.
        if (local) {
          let previous = performance.now();
          clock = setInterval(() => {
            const now = performance.now();
            const state = engine!.state.playback!;
            if (!state.paused)
              engine!.reportLocal(generation, state.position + (now - previous) / 1000, false);
            previous = now;
          }, 200);
        }
        pause(false);
        const resumed = Date.now() + 10000;
        while (engine.state.playback!.encodedUntil <= head && Date.now() < resumed)
          await delay(100);
        assert.ok(engine.state.playback!.encodedUntil > head);
        pause(true);
        await delay(1800);
        head = engine.state.playback!.encodedUntil;
        await delay(3000);
        assert.equal(engine.state.playback!.encodedUntil, head);
        const position = engine.state.playback!.position;
        pause(false);
        await delay(4000);
        assert.ok(engine.state.playback!.encodedUntil > head);
        // A subtitled film is held by the engine 2 × SHARED_LEAD ahead of the shared position,
        // which itself stays SHARED_LEAD behind the last piece: on resuming it may refill up to
        // that reserve, never the whole film.
        assert.ok(
          engine.state.playback!.encodedUntil - head <= (local ? 8 : 2 * SHARED_LEAD - 2),
          'resume stays paced, allowing local 1.25x refill and segment rounding',
        );
        const segments = playlistSegments(await engine.playlist('480p/index.m3u8'));
        assert.ok(segments.length > 0);
        // That reserve in 2 s pieces, plus the one being played and one of rounding.
        if (!local) assert.ok(segments.length <= SHARED_LEAD + 2, `${segments.length} pieces`);
        if (!local) assert.ok(engine.state.playback!.position > position);
        assert.equal(engine.state.generation, generation);
        assert.equal(fixture.requests(), requests);
        clearInterval(clock);
        await engine.stop();
      }
    } finally {
      clearInterval(clock);
      await engine?.stop();
      await fixture.close();
    }
  },
);

test('streaming master playlist keeps text subtitle groups', () => {
  assert.match(
    addSubtitleGroups('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n480p/index.m3u8\n', [
      {
        index: 3,
        label: 'Español',
        language: 'spa',
        codec: 'subrip',
        default: false,
        supported: true,
      },
    ]),
    /sub3\/index.m3u8/,
  );
});
