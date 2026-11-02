import { test, expect, type Worker } from '@playwright/test';

test('old LG processes video in an ES5 worker and expands the picture without native fullscreen', async ({
  browser,
  request,
}) => {
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    userAgent: 'Mozilla/5.0 (Linux; NetCast; U) Chrome/38.0.2125.122 SmartTV/7.0',
  });
  await context.addInitScript(() => {
    Element.prototype.requestFullscreen = () => {
      throw new Error('Legacy TV native fullscreen must not be called');
    };
  });
  await context.route('**/assets/tv-worker-*.js', async (route) => {
    const response = await route.fetch();
    // Reproduce missing runtime APIs in the worker, separately from the page.
    await route.fulfill({
      response,
      body:
        'Array.from=undefined;Object.entries=undefined;Uint8Array.from=undefined;\n' +
        (await response.text()),
    });
  });
  const page = await context.newPage();
  const workers: Worker[] = [];
  const errors: string[] = [];
  page.on('worker', (worker) => workers.push(worker));
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await request.post('/api/demo', { headers, data: {} });
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).stream.phase, {
        timeout: 60000,
      })
      .toBe('live');
    const state = await (await request.get('/api/status')).json();
    await page.goto(state.viewerUrl);
    const play = page.getByRole('button', { name: 'Reproducir emisión' });
    if (await play.isVisible()) await play.click({ timeout: 1500 }).catch(() => {});
    const video = page.locator('video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30000 })
      .toBeGreaterThan(0.5);
    await expect.poll(() => workers.length).toBeGreaterThan(0);
    expect(workers[0].url()).toMatch(/\/assets\/tv-worker-[a-f0-9]+\.js$/);
    expect(
      await workers[0].evaluate(() => [
        typeof Array.from,
        typeof Object.entries,
        typeof Uint8Array.from,
      ]),
    ).toEqual(['function', 'function', 'function']);
    const initialSource = await video.getAttribute('src');
    const generation = state.stream.generation;
    await page.locator('.managed-player').hover();
    await page.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
    await expect(page.locator('body')).toHaveClass(/tv-fullscreen/);
    expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    expect(
      await page.locator('#video-container').evaluate((element) => {
        const box = element.getBoundingClientRect();
        return (
          box.width === innerWidth && box.height === innerHeight && box.top === 0 && box.left === 0
        );
      }),
    ).toBe(true);
    const progression = await video.evaluate(async (v: HTMLVideoElement) => {
      const time = v.currentTime;
      const frames = v.getVideoPlaybackQuality().totalVideoFrames;
      await new Promise((done) => setTimeout(done, 6000));
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(v, 0, 0, 16, 16);
      const pixels = ctx.getImageData(0, 0, 16, 16).data;
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4) sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
      return {
        elapsed: v.currentTime - time,
        frames: v.getVideoPlaybackQuality().totalVideoFrames - frames,
        brightness: sum / (16 * 16 * 3),
        rate: v.playbackRate,
      };
    });
    expect(progression.elapsed).toBeGreaterThan(4);
    expect(progression.frames).toBeGreaterThan(90);
    expect(progression.brightness).toBeGreaterThan(10);
    expect(progression.rate).toBe(1);
    expect(await video.getAttribute('src')).toBe(initialSource);
    await page.screenshot({ path: 'artifacts/lg-viewport-fullscreen.png' });
    await page.locator('.managed-player').hover();
    await page.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).click();
    await expect(page.locator('body')).not.toHaveClass(/tv-fullscreen/);
    await page.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/tv-fullscreen/);
    await page.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
    await page.evaluate(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 461, bubbles: true })),
    );
    await expect(page.locator('body')).not.toHaveClass(/tv-fullscreen/);
    expect((await (await request.get('/api/status')).json()).stream.generation).toBe(generation);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await request.post('/api/stop', { headers, data: {} });
  }
});
