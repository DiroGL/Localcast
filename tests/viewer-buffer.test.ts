import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import {
  BUFFER_PLANS,
  bufferedAhead,
  bufferSetting,
  hlsBuffering,
  nextBufferLevel,
  type Stall,
} from '../packages/shared/src/playback-buffer.js';

// The viewer page is plain ES5 that cannot import the shared module, so it carries its own copy of
// the level rules. This loads that copy and holds it to the shared one, so they cannot drift apart.
const source = readFileSync('apps/web/public/viewer/viewer.js', 'utf8');
const start = source.indexOf('var SHORT_PLAN');
const end = source.indexOf('var diagnosticId');
assert.ok(start > 0 && end > start, 'the buffer section of the viewer is found');

// Objects made inside the vm have another prototype; compare them as plain data.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function viewer(
  setting: ReturnType<typeof bufferSetting> | undefined,
  saved?: unknown,
  film = false,
) {
  const stored = new Map<string, string>();
  if (saved) stored.set('localcast.bufferLevel', JSON.stringify(saved));
  const config: Record<string, unknown> = {};
  const context = createContext({
    window: {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
    },
    isFinite,
    JSON,
    Date,
    Math,
    Number,
    config,
  });
  runInContext(
    `var state = ${setting ? JSON.stringify({ buffer: setting, playback: { seekable: film } }) : 'null'};
     var hls = { config: config };
     ${source.slice(start, end)}
     this.api = {
       level: function () { return bufferLevel; },
       plan: bufferPlan,
       next: function (stalls, now) { return nextBufferLevel(stalls, now); },
       set: setBufferLevel,
       apply: applyBuffer,
       escalate: shouldEscalate,
       ahead: bufferedAhead
     };`,
    context,
  );
  const api = (context as { api: Record<string, (...args: never[]) => unknown> }).api;
  return { api, config, stored };
}

test('the viewer picks the same profile and level as the shared rules', () => {
  const setting = bufferSetting('auto');
  const { api } = viewer(setting);
  assert.deepEqual(plain(api.plan()), BUFFER_PLANS.short);
  const now = 5_000_000;
  const cases: { stalls: Stall[]; level: number }[] = [
    { stalls: [], level: 0 },
    { stalls: [{ at: now - 1000, seconds: 1 }], level: 0 },
    { stalls: [{ at: now - 1000, seconds: 3 }], level: 0 },
    {
      stalls: [
        { at: now - 5000, seconds: 0.4 },
        { at: now - 1000, seconds: 0.4 },
      ],
      level: 1,
    },
    { stalls: [{ at: now - 90_000, seconds: 9 }], level: 2 },
    { stalls: [], level: 2 },
  ];
  for (const { stalls, level } of cases) {
    const { api: device } = viewer(setting, { level, changedAt: now - 700_000 });
    assert.equal(device.level(), level);
    assert.equal(
      device.next(stalls as never, now as never),
      nextBufferLevel({ level, levels: 3, stalls, now, changedAt: now - 700_000 }),
      JSON.stringify({ stalls, level }),
    );
  }
});

test('the viewer gives hls.js the same margin as the shared helper and keeps the level saved', () => {
  const setting = bufferSetting('auto');
  const { api, config, stored } = viewer(setting);
  api.set(1 as never, 123456 as never);
  assert.deepEqual(JSON.parse(stored.get('localcast.bufferLevel')!), {
    level: 1,
    changedAt: 123456,
  });
  api.apply();
  const expected = hlsBuffering(BUFFER_PLANS.balanced, { local: false, seekable: false });
  assert.equal(config.maxBufferLength, expected.maxBufferLength);
  assert.equal(config.maxMaxBufferLength, expected.maxMaxBufferLength);
  assert.equal(config.liveSyncDurationCount, expected.liveSyncDurationCount);
  assert.equal(config.initialLiveManifestSize, expected.initialLiveManifestSize);
  assert.deepEqual(plain(config.fragLoadPolicy), expected.fragLoadPolicy);
});

test('the viewer stays inside what the server allows and keeps today’s behaviour without it', () => {
  // Many devices on the network: the server sends two levels, the viewer never goes past them.
  const crowded = bufferSetting('auto', 8);
  const { api } = viewer(crowded, { level: 2, changedAt: 0 });
  assert.deepEqual(plain(api.plan()), BUFFER_PLANS.balanced);
  assert.equal(
    api.next([{ at: 999_000, seconds: 9 }] as never, 1_000_000 as never),
    1,
    'a stall cannot raise it past the second level',
  );
  // A server that sends nothing (an older version): the short profile, as before.
  const old = viewer(undefined, { level: 2, changedAt: 0 });
  assert.equal((old.api.plan() as { ahead: number }).ahead, BUFFER_PLANS.short.ahead);
  // A damaged saved value is ignored.
  const damaged = viewer(bufferSetting('auto'), { level: 'x', changedAt: 'y' });
  assert.equal(damaged.api.level(), 0);
});

test('the viewer loads a film as far ahead as the shared helper and a channel as before', () => {
  for (const mode of ['none', 'short', 'long', 'max'] as const)
    for (const film of [true, false]) {
      const { api, config } = viewer(bufferSetting(mode), undefined, film);
      api.apply();
      const expected = hlsBuffering(BUFFER_PLANS[mode], { local: false, seekable: film });
      assert.equal(config.maxBufferLength, expected.maxBufferLength, `${mode} film=${film}`);
      assert.equal(config.maxMaxBufferLength, expected.maxMaxBufferLength);
    }
});

test('the viewer measures the loaded margin as the shared helper does', () => {
  const { api } = viewer(bufferSetting('auto'));
  const stretches = [
    [0, 6],
    [20.25, 40],
  ];
  const ranges = {
    length: stretches.length,
    start: (index: number) => stretches[index][0],
    end: (index: number) => stretches[index][1],
  };
  for (const time of [0, 4, 6, 10, 20, 30, 40])
    assert.equal(
      api.ahead(ranges as never, time as never),
      bufferedAhead(ranges, time),
      `at ${time}`,
    );
});
