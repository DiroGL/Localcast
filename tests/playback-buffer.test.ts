import { bufferedAhead } from '../packages/shared/src/playback-buffer.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUFFER_PLANS,
  MANY_DEVICES,
  RELAX_AFTER_MS,
  bufferMode,
  bufferSetting,
  hlsBuffering,
  localVodBufferSeconds,
  nextBufferLevel,
  serverPlan,
  shouldEscalate,
  type BufferPlan,
} from '../packages/shared/src/playback-buffer.js';

test('local VOD reserve covers short interruptions and shrinks for high bitrates', () => {
  assert.equal(localVodBufferSeconds(), 12);
  assert.equal(localVodBufferSeconds(NaN), 12);
  assert.equal(localVodBufferSeconds(5_000_000), 12);
  assert.equal(localVodBufferSeconds(80_000_000), 6);
  assert.equal(localVodBufferSeconds(300_000_000), 3);
});

test('the short profile is what Localcast did before there was a choice', () => {
  const short = BUFFER_PLANS.short;
  assert.equal(localVodBufferSeconds(5_000_000, short), localVodBufferSeconds(5_000_000));
  assert.equal(short.ahead, 4);
  assert.equal(short.edgePieces, 2);
  assert.equal(short.burst, 3);
  assert.equal(short.reconnects, 3);
  assert.equal(short.reconnectTotal, 8);
  assert.equal(short.stallSeconds, 25);
  assert.equal(short.legacyPieces, 6);
  // hls.js own defaults for a piece, which the short profile must equal.
  const frag = hlsBuffering(short, { local: false, seekable: false }).fragLoadPolicy.default;
  assert.deepEqual(frag.errorRetry, { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 8000 });
});

test('a source is never given up while it is still being reconnected', () => {
  for (const plan of [...Object.values(BUFFER_PLANS), serverPlan('auto')])
    assert.ok(plan.stallSeconds > plan.reconnectTotal + 10, JSON.stringify(plan));
});

test('each profile is more patient than the one before and stays bounded', () => {
  const plans = [BUFFER_PLANS.short, BUFFER_PLANS.balanced, BUFFER_PLANS.long];
  for (const key of Object.keys(BUFFER_PLANS.short) as (keyof BufferPlan)[])
    for (let i = 1; i < plans.length; i++)
      // How fast Ver yo refills is a speed, not patience: it is the same in all three.
      if (key !== 'refill')
        assert.ok(plans[i][key] > plans[i - 1][key], `${key} grows with the profile`);
  // The longest reserve of a local film is bounded by seconds and by memory, whatever the bitrate.
  for (const plan of plans)
    for (const bitrate of [1_000_000, 8_000_000, 80_000_000, 400_000_000, undefined]) {
      const seconds = localVodBufferSeconds(bitrate, plan);
      assert.ok(seconds >= 3 && seconds <= plan.localMax, `${bitrate}: ${seconds}`);
      if (bitrate)
        assert.ok(
          Math.max(3, (seconds * bitrate) / 8) <=
            Math.max(plan.localMiB * 1024 * 1024, (3 * bitrate) / 8),
          'the reserve stays inside its memory limit',
        );
    }
  // A live channel is only ever 2 s pieces behind the edge: the margin has room in the window.
  for (const plan of plans) assert.ok(plan.edgePieces * 2 + plan.ahead <= 56);
});

test('settings choose the profiles and many devices cap the automatic ones', () => {
  assert.equal(bufferMode('nonsense'), 'auto');
  assert.equal(bufferMode(undefined), 'auto');
  assert.equal(bufferSetting('long').levels.length, 1);
  assert.deepEqual(bufferSetting('balanced').levels, [BUFFER_PLANS.balanced]);
  assert.equal(bufferSetting('auto').levels.length, 3);
  assert.equal(bufferSetting('auto', MANY_DEVICES - 1).levels.length, 3);
  assert.equal(bufferSetting('auto', MANY_DEVICES).levels.length, 2);
  assert.equal(bufferSetting('auto', 40).levels.at(-1), BUFFER_PLANS.balanced);
  // Someone who chose a profile by hand keeps it, however many devices there are.
  assert.deepEqual(bufferSetting('long', 40).levels, [BUFFER_PLANS.long]);
});

test('automatic keeps the cost to the provider as before and is patient with a failing source', () => {
  const auto = serverPlan('auto');
  assert.equal(auto.burst, BUFFER_PLANS.short.burst);
  assert.equal(auto.localMax, BUFFER_PLANS.balanced.localMax);
  assert.equal(auto.reconnects, BUFFER_PLANS.balanced.reconnects);
  assert.equal(auto.stallSeconds, BUFFER_PLANS.balanced.stallSeconds);
  assert.deepEqual(serverPlan('short'), BUFFER_PLANS.short);
  assert.deepEqual(serverPlan('nonsense'), auto);
});

test('hls.js gets the margin of the profile', () => {
  const live = hlsBuffering(BUFFER_PLANS.balanced, { local: false, seekable: false });
  assert.equal(live.maxBufferLength, 10);
  assert.equal(live.liveSyncDurationCount, 5);
  assert.equal(live.initialLiveManifestSize, 3);
  const film = hlsBuffering(BUFFER_PLANS.long, {
    local: true,
    seekable: true,
    bitrate: 200_000_000,
  });
  assert.equal(film.maxBufferLength, 8, 'a heavy local file keeps the reserve inside its memory');
  assert.equal(film.maxMaxBufferLength, film.maxBufferLength);
});

test('the 60 s profile is only chosen by hand', () => {
  assert.equal(bufferMode('max'), 'max');
  for (const devices of [1, MANY_DEVICES, 40])
    assert.ok(!bufferSetting('auto', devices).levels.includes(BUFFER_PLANS.max), `${devices}`);
  assert.deepEqual(bufferSetting('max', 40).levels, [BUFFER_PLANS.max]);
});

test('the 60 s profile loads a minute of a film and treats a live channel as Long does', () => {
  const film = (plan: BufferPlan) => hlsBuffering(plan, { local: false, seekable: true });
  const live = (plan: BufferPlan) => hlsBuffering(plan, { local: false, seekable: false });
  assert.equal(film(BUFFER_PLANS.max).maxBufferLength, 60);
  assert.equal(film(BUFFER_PLANS.max).maxMaxBufferLength, 60);
  assert.equal(film(BUFFER_PLANS.long).maxBufferLength, 20, 'the others do not change');
  assert.deepEqual(live(BUFFER_PLANS.max), live(BUFFER_PLANS.long));
  const server = serverPlan('max');
  assert.equal(server.burst, 60);
  for (const key of ['reconnects', 'reconnectTotal', 'stallSeconds', 'legacyPieces'] as const)
    assert.equal(server[key], BUFFER_PLANS.long[key], key);
  // Ver yo: a minute where the file is light, and never more memory than Long where it is heavy.
  assert.equal(localVodBufferSeconds(8_000_000, BUFFER_PLANS.max), 60);
  assert.equal(
    localVodBufferSeconds(200_000_000, BUFFER_PLANS.max),
    localVodBufferSeconds(200_000_000, BUFFER_PLANS.long),
  );
});

test('the no-margin profile is only chosen by hand and asks for the least anyone can do without', () => {
  const none = BUFFER_PLANS.none;
  const short = BUFFER_PLANS.short;
  assert.equal(bufferMode('none'), 'none');
  assert.deepEqual(bufferSetting('none', 40).levels, [none]);
  for (const devices of [1, MANY_DEVICES, 40])
    assert.ok(!bufferSetting('auto', devices).levels.includes(none), `${devices}`);
  // Nothing is asked for beyond Short, and nothing is read ahead of playback.
  for (const key of [
    'ahead',
    'filmAhead',
    'edgePieces',
    'startPieces',
    'burst',
    'localMax',
    'localMiB',
    'refill',
  ] as const)
    assert.ok(none[key] <= short[key], key);
  assert.equal(none.burst, 0);
  assert.equal(none.refill, 1);
  // A piece is 2 s: a player holds that, in a channel and in a film.
  for (const seekable of [true, false])
    assert.equal(hlsBuffering(none, { local: false, seekable }).maxBufferLength, 2);
  assert.equal(hlsBuffering(none, { local: false, seekable: false }).liveSyncDurationCount, 1);
  // Ver yo cannot keep less than the 3 s that one piece needs, however heavy or light the file.
  for (const bitrate of [1_000_000, 8_000_000, 400_000_000, undefined])
    assert.equal(localVodBufferSeconds(bitrate, none), 3, `${bitrate}`);
  // The source gets the patience Short gives it, and the server follows the chosen profile.
  for (const key of [
    'retries',
    'retryDelay',
    'reconnects',
    'reconnectTotal',
    'stallSeconds',
    'legacyPieces',
  ] as const)
    assert.equal(none[key], short[key], key);
  assert.deepEqual(serverPlan('none'), none);
});

test('a device rises one profile when it stalls and falls back after quiet minutes', () => {
  const base = { levels: 3, now: 1_000_000, changedAt: 900_000 };
  const stall = (ago: number, seconds: number) => ({ at: base.now - ago, seconds });
  // One short stall is forgiven; two within a minute, or one of three seconds, are not.
  assert.equal(shouldEscalate([stall(1000, 1)], base.now), false);
  assert.equal(shouldEscalate([stall(1000, 1), stall(20000, 0.5)], base.now), true);
  assert.equal(shouldEscalate([stall(1000, 3)], base.now), true);
  assert.equal(shouldEscalate([stall(70000, 1), stall(1000, 1)], base.now), false);
  assert.equal(nextBufferLevel({ ...base, level: 0, stalls: [stall(1000, 4)] }), 1);
  assert.equal(nextBufferLevel({ ...base, level: 1, stalls: [stall(1000, 4)] }), 2);
  // Never past what the server allows, and never below the first level.
  assert.equal(nextBufferLevel({ ...base, level: 2, stalls: [stall(1000, 4)] }), 2);
  assert.equal(nextBufferLevel({ ...base, level: 1, levels: 2, stalls: [stall(1000, 4)] }), 1);
  assert.equal(nextBufferLevel({ ...base, level: 5, levels: 1, stalls: [] }), 0);
  assert.equal(nextBufferLevel({ ...base, level: NaN, stalls: [] }), 0);
  // Quiet for ten minutes: one level down, once.
  const quiet = { ...base, level: 2, stalls: [], changedAt: base.now - RELAX_AFTER_MS };
  assert.equal(nextBufferLevel(quiet), 1);
  assert.equal(nextBufferLevel({ ...quiet, changedAt: base.now - RELAX_AFTER_MS + 1 }), 2);
  assert.equal(nextBufferLevel({ ...quiet, level: 0 }), 0);
  assert.equal(
    nextBufferLevel({ ...quiet, stalls: [stall(5000, 0.5)] }),
    2,
    'a recent stall resets',
  );
});

const loaded = (...stretches: [number, number][]) => ({
  length: stretches.length,
  start: (index: number) => stretches[index][0],
  end: (index: number) => stretches[index][1],
});

test('the loaded margin is what follows the position in the stretch being played', () => {
  assert.equal(bufferedAhead(loaded(), 0), 0);
  assert.equal(bufferedAhead(loaded([0, 12]), 4), 8);
  // A later stretch that is not joined to the current one does not count.
  assert.equal(bufferedAhead(loaded([0, 6], [20, 40]), 4), 2);
  assert.equal(bufferedAhead(loaded([0, 6], [20, 40]), 22), 18);
  // Between two stretches nothing is ready.
  assert.equal(bufferedAhead(loaded([0, 6], [20, 40]), 10), 0);
  // The position can sit a hair before the first frame loaded.
  assert.equal(bufferedAhead(loaded([10.25, 14]), 10), 4);
});
