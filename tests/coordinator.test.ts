import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Coordinator } from '../apps/server/src/coordinator.js';
import { idleState, StreamEngine } from '../packages/streaming/src/engine.js';
import { FirewallBridge } from '../apps/server/src/firewall.js';
import type { PrivateChannel } from '../packages/shared/src/index.js';

class FakeEngine extends EventEmitter {
  state = idleState();
  starts: string[] = [];
  running = 0;
  maximum = 0;
  canceled = false;
  cancel() {
    this.canceled = true;
  }
  async stop() {
    this.running = 0;
    this.state = idleState();
  }
  async start(channel: PrivateChannel) {
    this.canceled = false;
    this.starts.push(channel.id);
    this.running++;
    this.maximum = Math.max(this.maximum, this.running);
    this.state = { ...idleState(), phase: 'preparing', channel };
    await delay(15);
    if (this.canceled) throw new Error('Canceled');
    this.state = { ...this.state, phase: 'live' };
    this.emit('state');
  }
}
function setup(localOnly = false, suppliedFirewall?: FirewallBridge) {
  const engine = new FakeEngine();
  const firewall = suppliedFirewall ?? new FirewallBridge(undefined, true);
  if (!suppliedFirewall) firewall.start();
  let open = false;
  const coordinator = new Coordinator(
    engine as unknown as StreamEngine,
    firewall,
    () => ({
      networkAddress: '127.0.0.1',
      encoder: 'libx264',
      maxHeight: 480,
      sourceMode: 'auto',
      preset: 'balanced',
    }),
    async () => {
      open = true;
    },
    async () => {
      open = false;
    },
    true,
    localOnly,
  );
  return { engine, firewall, coordinator, isOpen: () => open };
}
const channel = (id: string): PrivateChannel => ({
  id,
  name: id,
  group: 'Test',
  favorite: false,
  kind: 'live',
  url: 'https://invalid.example/test',
});
test('rapid selections only start the last queued source and never overlap ingests', async () => {
  const f = setup();
  f.coordinator.select(channel('a'));
  f.coordinator.select(channel('b'));
  f.coordinator.select(channel('c'));
  await f.coordinator.settled();
  assert.deepEqual(f.engine.starts, ['c']);
  assert.equal(f.engine.maximum, 1);
  assert.equal(f.isOpen(), true);
  await f.coordinator.stop();
  assert.equal(f.isOpen(), false);
  assert.equal(f.firewall.state.enabled, false);
});
test('stop cancels a source being prepared and closes emission access', async () => {
  const f = setup();
  f.coordinator.select(channel('a'));
  await delay(5);
  await f.coordinator.stop();
  assert.equal(f.engine.running, 0);
  assert.equal(f.engine.state.phase, 'idle');
  assert.equal(f.firewall.state.enabled, false);
  assert.equal(f.isOpen(), false);
});
test('loss of helper authorization stops an active source', async () => {
  const f = setup();
  f.coordinator.select(channel('a'));
  await f.coordinator.settled();
  f.firewall.state = { connected: false, enabled: true, verified: false, message: 'Lost' };
  f.firewall.emit('state');
  await f.coordinator.settled();
  assert.equal(f.isOpen(), false);
  assert.equal(f.engine.running, 0);
  assert.equal(f.engine.state.phase, 'error');
});
test('local playback runs without firewall permission and never opens or enables viewer access', async () => {
  const f = setup(true);
  f.firewall.state = { connected: false, enabled: false, verified: false, message: 'No helper' };
  f.coordinator.select(channel('private'));
  await f.coordinator.settled();
  assert.equal(f.engine.state.phase, 'live');
  assert.equal(f.isOpen(), false);
  assert.equal(f.firewall.state.enabled, false);
  f.firewall.emit('state');
  await f.coordinator.settled();
  assert.equal(f.engine.running, 1);
  await f.coordinator.stop();
  assert.equal(f.engine.running, 0);
  assert.equal(f.firewall.state.enabled, false);
});

function lazyFirewall(launch: () => Promise<void>) {
  // Test-mode requests simulate rules; authorization itself remains lazy and can be denied.
  const firewall = new FirewallBridge('test-session', true, async () => {
    await launch();
    firewall.start();
  });
  return firewall;
}

test('emission requests permission on demand, retries denial, and reuses the helper after stop', async () => {
  let attempts = 0;
  const firewall = lazyFirewall(async () => {
    if (++attempts === 1) throw new Error('Permiso cancelado. Pulsa Emitir para reintentar.');
  });
  const f = setup(false, firewall);
  assert.equal(attempts, 0);
  assert.equal(firewall.state.connected, false);
  f.coordinator.select(channel('denied'));
  await f.coordinator.settled();
  assert.equal(attempts, 1);
  assert.equal(f.engine.state.phase, 'error');
  assert.deepEqual(f.engine.starts, []);
  assert.equal(f.isOpen(), false);
  assert.equal(firewall.state.enabled, false);

  f.coordinator.select(channel('allowed'));
  await f.coordinator.settled();
  assert.equal(attempts, 2);
  assert.deepEqual(f.engine.starts, ['allowed']);
  assert.equal(f.isOpen(), true);
  await f.coordinator.stop();
  assert.equal(firewall.state.connected, true);
  assert.equal(firewall.state.enabled, false);

  f.coordinator.select(channel('again'));
  await f.coordinator.settled();
  assert.equal(attempts, 2);
  assert.equal(f.isOpen(), true);
  await f.coordinator.stop();
  await firewall.close();
});

test('stop during the permission prompt prevents a late acceptance from starting emission', async () => {
  let accept!: () => void;
  const firewall = lazyFirewall(() => new Promise<void>((resolve) => (accept = resolve)));
  const f = setup(false, firewall);
  f.coordinator.select(channel('canceled'));
  await delay(5);
  assert.equal(f.engine.state.phase, 'preparing');
  assert.equal(firewall.state.enabled, false);
  await f.coordinator.stop();
  accept();
  await firewall.ensureConnected();
  assert.equal(f.engine.state.phase, 'idle');
  assert.deepEqual(f.engine.starts, []);
  assert.equal(f.isOpen(), false);
  assert.equal(firewall.state.enabled, false);
  await firewall.close();
});

test('selections during the prompt share one authorization and emit only the latest selection', async () => {
  let attempts = 0;
  let accept!: () => void;
  const firewall = lazyFirewall(() => {
    attempts++;
    return new Promise<void>((resolve) => (accept = resolve));
  });
  const f = setup(false, firewall);
  f.coordinator.select(channel('first'));
  await delay(5);
  f.coordinator.select(channel('latest'));
  await delay(5);
  accept();
  await f.coordinator.settled();
  assert.equal(attempts, 1);
  assert.deepEqual(f.engine.starts, ['latest']);
  assert.equal(f.isOpen(), true);
  await f.coordinator.stop();
  await firewall.close();
});

test('local playback never launches the permission helper', async () => {
  let attempts = 0;
  const firewall = lazyFirewall(async () => {
    attempts++;
  });
  const f = setup(true, firewall);
  f.coordinator.select(channel('private'));
  await f.coordinator.settled();
  assert.equal(attempts, 0);
  assert.equal(f.engine.state.phase, 'live');
  assert.equal(firewall.state.connected, false);
  assert.equal(firewall.state.enabled, false);
  await f.coordinator.stop();
  await firewall.close();
});
