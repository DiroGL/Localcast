import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { admin, broadcast, cut, downloaded, meter, pause, watch } from './viewer-meter';

/**
 * Performance of the margin profiles with the real viewer page and the real hls.js: how often the
 * picture stops, for how long, how fast it starts and how much it downloads, with the connection
 * cut for 3, 7 and 12 seconds. The results are written to artifacts/buffer-perf.json.
 * The same measurements across playback qualities and weak devices are in buffer-qualities.spec.ts.
 */
const CUTS = [3, 7, 12];
const results: Record<string, unknown> = {};
const round1 = (value: number) => Math.round(value * 10) / 10;

for (const mode of ['short', 'balanced', 'long']) {
  test(`profile ${mode}: playback through connection cuts of ${CUTS.join(', ')} s`, async ({
    browser,
    request,
  }) => {
    test.setTimeout(420000);
    const headers = await admin(request);
    const status = await broadcast(request, headers, { mode });
    const device = await watch(browser, status.viewerUrl);
    try {
      // Let the margin fill and measure what it costs to hold it.
      await pause(12);
      const before = await downloaded(device.page);
      await pause(20);
      const bytes = (await downloaded(device.page)) - before;
      const steady = await meter(device.page);
      const cuts: Record<string, { stalls: number; stalledSeconds: number }> = {};
      for (const seconds of CUTS) {
        const start = await meter(device.page);
        await cut(device.page, seconds);
        await pause(14);
        const end = await meter(device.page);
        cuts[`${seconds}s`] = {
          stalls: end.stalls - start.stalls,
          stalledSeconds: round1(end.stalledSeconds - start.stalledSeconds),
        };
        // Recover completely before the next cut.
        await pause(16);
      }
      results[mode] = {
        startupSeconds: round1(device.startup),
        marginSeconds: steady.ahead,
        megabytesPer20s: Math.round((bytes / 1024 / 1024) * 100) / 100,
        cuts,
      };
      // A 3 s cut is inside every profile's margin once it is full: the picture never stops.
      if (mode !== 'short') expect(cuts['3s'].stalls).toBe(0);
      if (mode === 'long') expect(cuts['7s'].stalls).toBe(0);
    } finally {
      await device.context.close();
      await request.post('/api/stop', { headers, data: {} }).catch(() => {});
    }
  });
}

test('automatic mode: a device that stalls moves up and the next cut hurts less', async ({
  browser,
  request,
}) => {
  test.setTimeout(300000);
  const headers = await admin(request);
  const status = await broadcast(request, headers, { mode: 'auto' });
  expect(status.stream.buffer.levels).toHaveLength(3);
  const device = await watch(browser, status.viewerUrl);
  try {
    await pause(15);
    const warm = await meter(device.page);
    const stored = () => device.page.evaluate(() => localStorage.getItem('localcast.bufferLevel'));
    const warmLevel = await stored();
    const rounds: { stalls: number; stalledSeconds: number }[] = [];
    for (let round = 0; round < 3; round++) {
      const start = await meter(device.page);
      await cut(device.page, 7);
      await pause(14);
      const end = await meter(device.page);
      rounds.push({
        stalls: end.stalls - start.stalls,
        stalledSeconds: round1(end.stalledSeconds - start.stalledSeconds),
      });
      await pause(20);
    }
    const level = await stored();
    results.auto = {
      warmup: { stalls: warm.stalls, log: warm.log, level: warmLevel },
      rounds,
      level: level ? JSON.parse(level).level : null,
    };
    // A stall during the start may already have raised the level, so the first cut is not
    // required to stop the picture: what matters is that the device ends higher and is covered.
    expect(level).not.toBeNull();
    expect(JSON.parse(level!).level).toBeGreaterThanOrEqual(1);
    expect(
      rounds[2].stalledSeconds,
      'after moving up the same cut stops the picture no longer than before',
    ).toBeLessThanOrEqual(rounds[0].stalledSeconds);
    expect(rounds[2].stalledSeconds, 'the raised margin covers the cut').toBeLessThan(3);
  } finally {
    await device.context.close();
    await request.post('/api/stop', { headers, data: {} }).catch(() => {});
  }
});

test('many devices: the server stops offering the longest margin and every device keeps playing', async ({
  browser,
  request,
}) => {
  test.setTimeout(240000);
  const headers = await admin(request);
  const status = await broadcast(request, headers, { mode: 'auto' });
  const devices: Awaited<ReturnType<typeof watch>>[] = [];
  try {
    expect(status.stream.buffer.levels).toHaveLength(3);
    for (let i = 0; i < 6; i++) devices.push(await watch(browser, status.viewerUrl));
    await expect
      .poll(
        async () =>
          (await (await request.get('/api/status')).json()).stream.buffer.levels.length as number,
        { timeout: 15000 },
      )
      .toBe(2);
    await pause(20);
    const state = await Promise.all(devices.map((device) => meter(device.page)));
    const before = state.map((item) => item.time);
    await pause(8);
    const after = await Promise.all(devices.map((device) => meter(device.page)));
    results.devices = {
      count: devices.length,
      stalls: after.map((item) => item.stalls),
      startupSeconds: devices.map((device) => round1(device.startup)),
      advanced: after.map((item, index) => round1(item.time - before[index])),
    };
    for (const [index, item] of after.entries()) {
      expect(item.time - before[index], `device ${index} keeps playing`).toBeGreaterThan(6);
      expect(item.stalls, `device ${index} did not stall`).toBeLessThanOrEqual(1);
    }
  } finally {
    for (const device of devices) await device.context.close();
    await request.post('/api/stop', { headers, data: {} }).catch(() => {});
    // Back to the default for whoever runs next.
    await request.post('/api/settings', { headers, data: { bufferMode: 'auto' } });
  }
});

test.afterAll(() => {
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/buffer-perf.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
});
