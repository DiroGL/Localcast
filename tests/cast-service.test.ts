import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {
  CastGroup,
  CastService,
  castBaseUrl,
  type CastSource,
} from '../apps/server/src/cast/service.js';
import { CastClient } from '../apps/server/src/cast/client.js';
import { describeError } from '../packages/shared/src/errors.js';
import { fakeChromecast, until } from './helpers/fake-chromecast.js';

const device = { address: '192.0.2.10', name: 'Salón' };

async function setup() {
  const fake = await fakeChromecast();
  const source = {
    active: true,
    phase: 'live' as CastSource['phase'],
    generation: 'one' as string | null,
    audio: 1 as number | null,
    title: 'Canal uno',
    reachable: true,
    height: 720,
  };
  let connections = 0;
  const cast = new CastService(
    () => ({
      ...source,
      baseUrl: () => (source.reachable ? 'http://192.0.2.2:3001' : null),
    }),
    (address) => {
      connections++;
      return CastClient.connect(address, 8009, fake.transport, { timeoutMs: 1000 });
    },
    { retryMs: 20, struggle: { stalls: 3, windowMs: 5000, stuckMs: 150 } },
  );
  const playing = async () => {
    cast.start(device);
    await until(() => cast.state.phase === 'playing');
  };
  const finish = async () => {
    await cast.close();
    await fake.close();
  };
  return { fake, source, cast, playing, finish, connections: () => connections };
}
const urls = (loads: Record<string, any>[]) => loads.map((load) => load.media.contentId);

test('starting loads the filtered playlist from the broadcast interface and reports playback', async () => {
  const f = await setup();
  const phases: string[] = [];
  f.cast.on('state', () => phases.push(f.cast.state.phase));
  await f.playing();
  assert.deepEqual(urls(f.fake.loads()), ['http://192.0.2.2:3001/live/one/cast.m3u8?audio=1']);
  assert.equal(f.fake.loads()[0].media.metadata.title, 'Canal uno');
  assert.deepEqual(f.cast.state.device, device);
  assert.equal(f.cast.state.quality, 720);
  assert.equal(phases[0], 'connecting');
  await f.finish();
});

test('only the chosen receiver may read the video, and only while casting', async () => {
  const f = await setup();
  assert.equal(f.cast.allows(device.address), false);
  await f.playing();
  assert.equal(f.cast.allows(device.address), true);
  assert.equal(f.cast.allows(`::ffff:${device.address}`), true);
  assert.equal(f.cast.allows('192.0.2.11'), false);
  assert.equal(f.cast.allows(undefined), false);
  await f.cast.stop();
  assert.equal(f.cast.allows(device.address), false);
  await f.finish();
});

test('a new generation or audio track is sent again on the same connection', async () => {
  const f = await setup();
  await f.playing();
  f.cast.sync();
  await delay(40);
  assert.equal(f.fake.loads().length, 1, 'an unchanged broadcast is not reloaded');
  Object.assign(f.source, { phase: 'preparing', generation: null });
  f.cast.sync();
  assert.equal(f.cast.state.phase, 'waiting');
  // The receiver fails on the retired playlist while the next one is prepared.
  f.fake.player('IDLE', { idleReason: 'ERROR' });
  await delay(40);
  assert.equal(f.cast.state.phase, 'waiting');
  Object.assign(f.source, { phase: 'live', generation: 'two', title: 'Canal dos' });
  f.cast.sync();
  await until(() => f.fake.loads().length === 2 && f.cast.state.phase === 'playing');
  f.source.audio = 2;
  f.cast.sync();
  await until(() => f.fake.loads().length === 3 && f.cast.state.phase === 'playing');
  assert.deepEqual(urls(f.fake.loads()).slice(1), [
    'http://192.0.2.2:3001/live/two/cast.m3u8?audio=1',
    'http://192.0.2.2:3001/live/two/cast.m3u8?audio=2',
  ]);
  assert.equal(f.connections(), 1);
  await f.finish();
});

test('stopping the cast or the broadcast closes the receiver application', async () => {
  for (const reason of ['user', 'broadcast']) {
    const f = await setup();
    await f.playing();
    if (reason === 'user') await f.cast.stop();
    else {
      Object.assign(f.source, { active: false, phase: 'idle', generation: null });
      f.cast.sync();
    }
    await until(() => f.fake.stops().length === 1);
    assert.equal(f.cast.state.phase, 'idle');
    await f.finish();
  }
});

test('another application, a stop from the phone and a lost link end the session', async () => {
  for (const event of ['taken', 'cancelled', 'lost']) {
    const f = await setup();
    await f.playing();
    if (event === 'taken') f.fake.takeOver();
    else if (event === 'cancelled') f.fake.player('IDLE', { idleReason: 'CANCELLED' });
    else f.fake.drop();
    await until(() => !f.cast.allows(device.address));
    assert.equal(f.cast.state.phase, event === 'lost' ? 'error' : 'idle');
    f.source.generation = 'two';
    f.cast.sync();
    await delay(40);
    assert.equal(f.fake.loads().length, 1, 'an ended session must not come back by itself');
    if (event === 'taken') assert.equal(f.fake.stops().length, 0);
    await f.finish();
  }
});

test('one rejected load is retried; repeated rejection ends with a public error code', async () => {
  const f = await setup();
  f.fake.behaviour.failLoads = 1;
  await f.playing();
  assert.equal(f.fake.loads().length, 2);
  await f.cast.stop();
  f.fake.behaviour.failLoads = 2;
  f.cast.start(device);
  await until(() => f.cast.state.phase === 'error');
  assert.match(f.cast.state.message, /^E804 · /);
  assert.equal(describeError(f.cast.state.message), f.cast.state.message);
  assert.equal(f.cast.allows(device.address), false);
  await f.finish();
});

test('a receiver that never leaves buffering stays visible as buffering', async () => {
  const f = await setup();
  f.fake.behaviour.finalState = 'BUFFERING';
  f.cast.start(device);
  await until(() => f.cast.state.phase === 'buffering');
  assert.match(f.cast.state.message, /calidad menor/);
  await f.finish();
});

/** One stop-and-go of the receiver, long enough to be seen and too short to count as stuck. */
async function stall(f: Awaited<ReturnType<typeof setup>>) {
  f.fake.player('BUFFERING');
  await until(() => f.cast.state.phase === 'buffering');
  f.fake.player('PLAYING');
  await until(() => f.cast.state.phase === 'playing');
}

test('a television that keeps stopping is sent a lower quality by itself', async () => {
  const f = await setup();
  f.cast.start(device, 1080);
  await until(() => f.cast.state.phase === 'playing');
  await stall(f);
  await stall(f);
  assert.equal(f.fake.loads().length, 1, 'two stops are not yet a pattern');
  f.fake.player('BUFFERING');
  // 720 is already the best this broadcast has, so the next real step down is 480.
  await until(() => f.fake.loads().length === 2 && f.cast.state.phase === 'playing');
  assert.equal(f.cast.state.quality, 480);
  assert.match(f.cast.state.message, /480p/);
  // Nothing lower to offer: it is left alone instead of being reloaded for ever.
  for (let i = 0; i < 4; i++) await stall(f);
  assert.equal(f.fake.loads().length, 2);
  await f.finish();
});

test('a television stuck loading is also sent a lower quality', async () => {
  const f = await setup();
  await f.playing();
  f.fake.player('BUFFERING');
  await until(() => f.fake.loads().length === 2 && f.cast.state.phase === 'playing');
  assert.equal(f.cast.state.quality, 480);
  await f.finish();
});

test('stopping while still connecting never loads video', async () => {
  const f = await setup();
  f.cast.start(device);
  await f.cast.stop();
  await delay(80);
  assert.equal(f.fake.loads().length, 0);
  assert.equal(f.cast.state.phase, 'idle');
  await f.finish();
});

test('invalid requests are refused before anything is contacted', async () => {
  const f = await setup();
  assert.throws(() => f.cast.start({ ...device, address: 'televisor.local' }), /^Error: E801/);
  assert.throws(() => f.cast.start(device, 2160), /^Error: E801/);
  f.source.reachable = false;
  assert.throws(() => f.cast.start(device), /^Error: E801/);
  Object.assign(f.source, { reachable: true, phase: 'idle', active: false, generation: null });
  assert.throws(() => f.cast.start(device), /^Error: E802/);
  assert.equal(f.connections(), 0);
  await f.finish();
});

test('the playlist address uses the open interface that shares the receiver subnet', () => {
  const lan = { name: 'Ethernet', address: '192.0.2.2', netmask: '255.255.255.0', cidr: '' };
  const vpn = { name: 'Hamachi', address: '25.0.0.2', netmask: '255.0.0.0', cidr: '' };
  assert.equal(castBaseUrl('192.0.2.10', [vpn, lan], 3001), 'http://192.0.2.2:3001');
  assert.equal(castBaseUrl('198.51.100.10', [vpn, lan], 3001), null);
  assert.equal(castBaseUrl('192.0.2.2', [lan], 3001), null, 'the server itself is not a receiver');
  assert.equal(castBaseUrl('192.0.2.10', [], 3001), null);
});

test('the same broadcast plays on two televisions, each with its own quality and stop', async () => {
  const fakes = new Map([
    ['192.0.2.10', await fakeChromecast()],
    ['192.0.2.11', await fakeChromecast()],
  ]);
  const casts = new CastGroup(
    () =>
      new CastService(
        () => ({
          active: true,
          phase: 'live',
          generation: 'one',
          audio: 1,
          title: 'Canal uno',
          baseUrl: () => 'http://192.0.2.2:3001',
        }),
        (address) =>
          CastClient.connect(address, 8009, fakes.get(address)!.transport, { timeoutMs: 1000 }),
      ),
  );
  const phases = () => casts.states.map((state) => `${state.device!.name} ${state.phase}`);
  casts.start({ address: '192.0.2.10', name: 'Salón' }, 480);
  casts.start({ address: '192.0.2.11', name: 'Cocina' }, 1080);
  await until(() => phases().join() === 'Salón playing,Cocina playing');
  assert.equal(casts.maxHeight('::ffff:192.0.2.10'), 480);
  assert.equal(casts.maxHeight('192.0.2.11'), 1080);
  assert.equal(casts.allows('192.0.2.12'), false);

  await casts.stop('192.0.2.10');
  assert.deepEqual(phases(), ['Salón idle', 'Cocina playing']);
  assert.equal(casts.allows('192.0.2.10'), false);
  assert.equal(casts.allows('192.0.2.11'), true);

  await casts.close();
  assert.deepEqual(phases(), ['Salón idle', 'Cocina idle']);
  assert.throws(() => casts.start({ address: 'televisor.local', name: 'Otro' }), /^Error: E801/);
  assert.equal(casts.states.length, 2);
  for (const fake of fakes.values()) await fake.close();
});
