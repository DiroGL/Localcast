import { test, expect } from '@playwright/test';

test('live viewers retain a small delay after a network stall until En directo is pressed', async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const boot = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': boot.token };
  const context = await browser.newContext();
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  let release: (() => void) | undefined;
  try {
    expect((await request.post('/api/demo', { headers })).ok()).toBe(true);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).stream.phase, {
        timeout: 30000,
      })
      .toBe('live');
    const state = (await (await request.get('/api/status')).json()).stream;
    await Promise.all(
      pages.map(async (page, i) => {
        await page.goto(`http://127.0.0.1:3111/ver?tv=${i === 0 ? '0' : '2'}`);
        const play = page.getByRole('button', { name: 'Reproducir emisión' });
        if (await play.isVisible()) await play.click({ timeout: 1500 }).catch(() => {});
        await expect
          .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), {
            timeout: 20000,
          })
          .toBeGreaterThan(3);
      }),
    );
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const blocked = [0, 0];
    await Promise.all(
      pages.map(async (page, i) => {
        await page.locator('video').evaluate((v: HTMLVideoElement) => {
          let previous = v.currentTime;
          const measurement = { jumps: [] as number[], waiting: 0, rates: [] as number[] };
          (window as any).liveStability = measurement;
          v.addEventListener('seeking', () => measurement.jumps.push(v.currentTime - previous));
          v.addEventListener('waiting', () => measurement.waiting++);
          v.addEventListener('ratechange', () => measurement.rates.push(v.playbackRate));
          setInterval(() => {
            previous = v.currentTime;
          }, 20);
        });
        await page.route('**/live/*/*/segment_*.ts', async (route) => {
          blocked[i]++;
          await gate;
          await route.continue().catch(() => {});
        });
      }),
    );
    await expect.poll(() => blocked.every((n) => n > 0), { timeout: 10000 }).toBe(true);
    await pages[0].waitForTimeout(8000);
    const stalled = await Promise.all(
      pages.map((page) => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)),
    );
    release();
    await Promise.all(
      pages.map(async (page, i) => {
        await expect
          .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), {
            timeout: 12000,
          })
          .toBeGreaterThan(stalled[i] + 3);
      }),
    );
    // Keep observing beyond the custom synchronizer's cooldown as well as the HLS recovery.
    await pages[0].waitForTimeout(10000);
    for (const page of pages) {
      const measurement = await page.evaluate(() => (window as any).liveStability);
      expect(measurement.waiting).toBeGreaterThan(0);
      expect(measurement.jumps.filter((jump: number) => Math.abs(jump) > 0.5)).toEqual([]);
      expect(measurement.rates.every((rate: number) => rate === 1)).toBe(true);
      await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1);
      const before = await page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime);
      await page.locator('.managed-player').hover();
      await page
        .getByRole('button', { name: 'Ir al directo', exact: true })
        .click({ timeout: 3000 });
      // The chosen live point may already be close after HLS adjusts its startup margin.
      await expect
        .poll(() => page.evaluate(() => (window as any).liveStability.jumps.length))
        .toBeGreaterThan(measurement.jumps.length);
      await expect
        .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(before + 2);
    }
    expect((await (await request.get('/api/status')).json()).stream.generation).toBe(
      state.generation,
    );
  } finally {
    release?.();
    await context.close();
    await request.post('/api/stop', { headers });
  }
});
