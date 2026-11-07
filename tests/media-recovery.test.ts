import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { Coordinator } from '../apps/server/src/coordinator.js';
import { FirewallBridge } from '../apps/server/src/firewall.js';
import { mediaFixture } from './helpers/media-fixture.js';

test(
  'a real FFmpeg failure recovers through provider 503s without losing position or tracks',
  { timeout: 60000 },
  async () => {
    const fixture = await mediaFixture(60, { width: 320, height: 180, audioCodec: 'eac3' });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), true);
    const firewall = new FirewallBridge(undefined, true);
    const settings = {
      hideAdult: false,
      networkAddress: '',
      encoder: 'libx264' as const,
      maxHeight: 360,
      sourceMode: 'auto' as const,
      preset: 'balanced' as const,
    };
    const coordinator = new Coordinator(
      engine,
      firewall,
      () => settings,
      async () => {},
      async () => {},
      true,
      true,
    );
    try {
      coordinator.select(
        {
          id: 'recover',
          name: 'Recovery fixture',
          group: 'Test',
          kind: 'vod',
          favorite: false,
          url: fixture.url,
        },
        false,
        { offset: 5 },
      );
      await coordinator.settled();
      assert.equal(engine.state.phase, 'live');
      engine.changePlayback({ audio: 2, subtitle: 3 });
      const position = Math.min(6, engine.state.playback!.encodedUntil);
      engine.reportLocal(engine.state.generation!, position, false);
      const generation = engine.state.generation,
        requests = fixture.requests();
      fixture.failRequests(2);
      (engine as unknown as { child: ChildProcess }).child.kill();
      const end = Date.now() + 30000;
      while (
        (engine.state.generation === generation || engine.state.phase !== 'live') &&
        Date.now() < end
      )
        await delay(100);
      assert.equal(engine.state.phase, 'live');
      assert.notEqual(engine.state.generation, generation);
      assert.equal(engine.state.playback!.position, position);
      assert.equal(engine.state.playback!.audio, 2);
      assert.equal(engine.state.playback!.subtitle, 3);
      assert.equal(firewall.state.enabled, false);
      assert.ok(fixture.requests() >= requests + 3);
    } finally {
      await coordinator.stop();
      await fixture.close();
    }
  },
);
