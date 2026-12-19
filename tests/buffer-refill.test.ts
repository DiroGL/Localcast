import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { localVodBufferSeconds, serverPlan } from '../packages/shared/src/playback-buffer.js';
import { mediaFixture } from './helpers/media-fixture.js';

test(
  'local VOD replenishes a depleted reserve without reopening or preloading minutes',
  { timeout: 150000 },
  async (t) => {
    const fixture = await mediaFixture(180, { width: 320, height: 180, audioCodec: 'eac3' });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'refill'), true);
    let clock: NodeJS.Timeout | undefined;
    const ended: unknown[] = [];
    engine.on('ended', (event) => ended.push(event));
    try {
      await engine.start(
        {
          id: 'refill',
          name: 'Refill',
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
      const target = localVodBufferSeconds(engine.state.variants[0].bitrate, serverPlan(undefined));
      let previous = performance.now();
      let position = 0;
      let maxAhead = 0;
      clock = setInterval(() => {
        const now = performance.now();
        if (!engine.state.playback!.paused) {
          position += (now - previous) / 1000;
          engine.reportLocal(generation, position, false);
        }
        previous = now;
        const state = engine.state.playback!;
        maxAhead = Math.max(maxAhead, state.encodedUntil - state.position);
      }, 200);
      await delay(4000);
      const requests = fixture.requests();
      // Stall only this test's owned media process. Unlike a user pause, playback
      // keeps consuming the reserve: this models an input or processing interruption.
      const child = (
        engine as unknown as { child: import('node:child_process').ChildProcessWithoutNullStreams }
      ).child;
      if (process.platform === 'win32') child.stdin.write('pause\n');
      else child.kill('SIGSTOP');
      await delay(7000);
      if (process.platform === 'win32') child.stdin.write('resume\n');
      else child.kill('SIGCONT');
      await delay(1700);
      const depleted = engine.state.playback!.encodedUntil - engine.state.playback!.position;
      assert.ok(depleted < target - 3, `interruption must consume the reserve: ${depleted}`);
      await delay(36000);
      const restored = engine.state.playback!.encodedUntil - engine.state.playback!.position;
      t.diagnostic(JSON.stringify({ target, depleted, restored, maxAhead }));
      assert.ok(
        restored >= target - 4,
        `reserve must refill instead of staying near empty: ${restored}`,
      );
      // A long user pause adds wall-clock lag in FFmpeg. Resuming must neither
      // preload that entire lag nor keep reception suspended with an empty buffer.
      engine.reportLocal(generation, position, true);
      await delay(2000);
      const pausedHead = engine.state.playback!.encodedUntil;
      await delay(22000);
      assert.equal(engine.state.playback!.encodedUntil, pausedHead);
      engine.reportLocal(generation, position, false);
      await delay(32000);
      const resumed = engine.state.playback!;
      t.diagnostic(
        JSON.stringify({ resumedAhead: resumed.encodedUntil - resumed.position, maxAhead }),
      );
      assert.ok(
        resumed.encodedUntil > pausedHead + 24,
        'reception must continue after a long pause',
      );
      assert.ok(resumed.encodedUntil - resumed.position >= target - 4);
      assert.ok(maxAhead <= target + 6, `reserve must remain bounded: ${maxAhead}`);
      assert.equal(engine.state.generation, generation);
      assert.equal(fixture.requests(), requests);
      assert.deepEqual(ended, []);
    } finally {
      clearInterval(clock);
      await engine.stop(true);
      await fixture.close();
    }
  },
);
