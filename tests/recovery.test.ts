import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Coordinator } from '../apps/server/src/coordinator.js';
import { FirewallBridge } from '../apps/server/src/firewall.js';
import { StreamEngine, idleState, type PlaybackOptions } from '../packages/streaming/src/engine.js';
import type { PrivateChannel } from '../packages/shared/src/index.js';

const source = (id = 'episode'): PrivateChannel => ({
  id,
  name: id,
  group: 'Test',
  kind: 'vod',
  favorite: false,
  url: 'https://invalid.example/private',
});
const settings = {
  hideAdult: false,
  networkAddress: '',
  encoder: 'libx264' as const,
  maxHeight: 360,
  sourceMode: 'auto' as const,
  preset: 'balanced' as const,
};
const probe = { width: 320, height: 180, fps: 25, audio: true, duration: 120, interlaced: false };
class RecoveringEngine extends EventEmitter {
  state = idleState();
  starts: { id: string; options: PlaybackOptions }[] = [];
  failures = 0;
  cancel() {}
  async stop() {
    this.state = idleState();
  }
  control() {
    return {
      offset: this.state.playback!.position,
      audio: 2,
      subtitle: 3,
      compatible: true,
      paused: this.state.playback!.paused,
      probe,
      encoder: 'libx264' as const,
    };
  }
  async start(
    channel: PrivateChannel,
    _settings: unknown,
    _demo: boolean,
    options: PlaybackOptions,
  ) {
    this.starts.push({ id: channel.id, options });
    if (this.failures-- > 0) throw new Error('fetch failed');
    this.state = {
      ...idleState(),
      phase: 'live',
      generation: `generation-${this.starts.length}`,
      channel,
      playback: {
        duration: 120,
        offset: options.offset ?? 0,
        position: options.offset ?? 17,
        seekable: true,
        audioTracks: [],
        subtitleTracks: [],
        audio: options.audio ?? 2,
        subtitle: options.subtitle ?? 3,
        compatible: true,
        paused: options.paused ?? false,
        encodedUntil: 25,
      },
    };
    this.emit('state');
  }
}
function setup() {
  const engine = new RecoveringEngine();
  const firewall = new FirewallBridge(undefined, true);
  const coordinator = new Coordinator(
    engine as unknown as StreamEngine,
    firewall,
    () => settings,
    async () => {},
    async () => {},
    true,
    true,
  );
  return { engine, coordinator, firewall };
}
async function until(condition: () => boolean, timeout = 16000) {
  const end = Date.now() + timeout;
  while (!condition() && Date.now() < end) await delay(30);
  assert.ok(condition(), 'expected recovery state before timeout');
}

test('a stalled episode reconnects at the played position, preserving tracks and compatible mode', async () => {
  const f = setup();
  f.coordinator.select(source());
  await f.coordinator.settled();
  const phases: string[] = [];
  f.coordinator.on('state', () => phases.push(f.engine.state.phase));
  f.engine.emit('ended', { error: 'La fuente dejó de enviar datos. Emisión detenida.' });
  assert.equal(f.engine.state.phase, 'reconnecting');
  await until(() => f.engine.starts.length === 2 && f.engine.state.phase === 'live');
  assert.equal(f.engine.starts[1].options.offset, 17);
  assert.equal(f.engine.starts[1].options.audio, 2);
  assert.equal(f.engine.starts[1].options.subtitle, 3);
  assert.equal(f.engine.starts[1].options.compatible, true);
  assert.equal(f.engine.starts[1].options.probe, probe);
  assert.ok(!phases.includes('idle'));
  assert.equal(f.firewall.state.enabled, false);
  await f.coordinator.stop();
});

test('stop and a new selection cancel a pending reconnection', async () => {
  for (const action of ['stop', 'select']) {
    const f = setup();
    f.coordinator.select(source());
    await f.coordinator.settled();
    f.engine.emit('ended', { error: 'La fuente dejó de enviar datos.' });
    if (action === 'stop') await f.coordinator.stop();
    else {
      f.coordinator.select(source('other'));
      await f.coordinator.settled();
    }
    await delay(1200);
    assert.deepEqual(
      f.engine.starts.map((start) => start.id),
      action === 'stop' ? ['episode'] : ['episode', 'other'],
    );
    await f.coordinator.stop();
  }
});

test(
  'permanent failure stops after three attempts and manual retry keeps the last position',
  { timeout: 20000 },
  async () => {
    const f = setup();
    f.coordinator.select(source());
    await f.coordinator.settled();
    f.engine.failures = 3;
    f.engine.emit('ended', { error: 'La fuente dejó de enviar datos.' });
    await until(() => f.engine.state.phase === 'error');
    assert.equal(f.engine.starts.length, 4);
    assert.match(f.engine.state.message, /^E106\b/);
    await delay(300);
    assert.equal(f.engine.starts.length, 4);
    f.coordinator.retry();
    await f.coordinator.settled();
    assert.equal(f.engine.state.playback!.position, 17);
    await f.coordinator.stop();
  },
);

test('access denials and stale browser retries never restart a different source', async () => {
  const f = setup();
  f.coordinator.select(source());
  await f.coordinator.settled();
  assert.throws(() => f.coordinator.retry(true, 'stale'), /E505/);
  f.engine.emit('ended', { error: 'HTTP 403 Forbidden' });
  await f.coordinator.settled();
  assert.equal(f.engine.state.phase, 'error');
  assert.match(f.engine.state.message, /^E201\b/);
  assert.equal(f.engine.starts.length, 1);
  f.coordinator.retry();
  await f.coordinator.settled();
  assert.equal(f.engine.starts.at(-1)!.options.offset, 17);
  await f.coordinator.stop();
});
