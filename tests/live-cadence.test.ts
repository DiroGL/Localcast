import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaFixture } from './helpers/media-fixture.js';

// A television follows a six-piece list. Pieces published in a burst push it out of that list.
test(
  'a subtitled title publishes its pieces at playing speed, without bursts',
  { timeout: 90000 },
  async () => {
    const fixture = await mediaFixture(60, { width: 1280, height: 720, subtitleInterval: 12 });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), false);
    try {
      await engine.start(
        {
          id: 'cadence',
          name: 'Synthetic cadence',
          group: 'Test',
          favorite: false,
          kind: 'vod',
          url: fixture.url,
        },
        {
          hideAdult: false,
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 720,
          sourceMode: 'auto',
          preset: 'balanced',
        },
        false,
        {},
      );
      const published: { at: number; last: number }[] = [];
      const started = performance.now();
      while (performance.now() - started < 30000) {
        const list = await engine.playlist('720p/index.m3u8').catch(() => '');
        const last = Number([...list.matchAll(/^segment_(\d+)\./gm)].at(-1)?.[1] ?? -1);
        if (last > (published.at(-1)?.last ?? -1))
          published.push({ at: (performance.now() - started) / 1000, last });
        await delay(100);
      }
      // The first seconds fill the initial margin on purpose.
      const steady = published.filter((piece) => piece.at > 8);
      const log = published.map((piece) => `${piece.at.toFixed(1)}s:${piece.last}`).join(' ');
      for (let i = 1; i < steady.length; i++) {
        assert.ok(steady[i].last - steady[i - 1].last <= 2, `burst: ${log}`);
        assert.ok(steady[i].at - steady[i - 1].at < 4, `gap: ${log}`);
      }
      assert.ok(steady.length >= 8, `too few pieces: ${log}`);
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);
