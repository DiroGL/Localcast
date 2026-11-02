import { test, expect } from '@playwright/test';

test('live viewer keeps decoding through a short network interruption without repeated resynchronization', async ({
  browser,
  request,
}) => {
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await request.post('/api/demo', { headers, data: {} });
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).stream.phase, {
        timeout: 60000,
      })
      .toBe('live');
    const state = await (await request.get('/api/status')).json();
    const playlist = await (
      await request.get(
        state.viewerUrl.replace('/ver', `/live/${state.stream.generation}/720p/index.m3u8`),
      )
    ).text();
    expect((playlist.match(/#EXTINF:/g) ?? []).length).toBeGreaterThanOrEqual(4);
    await page.goto(state.viewerUrl);
    const play = page.getByRole('button', { name: 'Reproducir emisión' });
    if (await play.isVisible()) await play.click({ timeout: 1500 }).catch(() => {});
    await expect
      .poll(
        () =>
          page
            .locator('video')
            .evaluate((v: HTMLVideoElement) =>
              v.buffered.length ? v.buffered.end(v.buffered.length - 1) - v.currentTime : 0,
            ),
        { timeout: 30000 },
      )
      .toBeGreaterThan(6);
    const before = await page.locator('video').evaluate((v: HTMLVideoElement) => ({
      frames: v.getVideoPlaybackQuality().totalVideoFrames,
      time: v.currentTime,
    }));
    const network = await context.newCDPSession(page);
    await network.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await new Promise((done) => setTimeout(done, 2500));
    await network.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await new Promise((done) => setTimeout(done, 5500));
    const after = await page.locator('video').evaluate((v: HTMLVideoElement) => ({
      frames: v.getVideoPlaybackQuality().totalVideoFrames,
      time: v.currentTime,
      ready: v.readyState,
    }));
    expect(after.frames - before.frames).toBeGreaterThan(120);
    expect(after.time - before.time).toBeGreaterThan(6);
    expect(after.ready).toBeGreaterThanOrEqual(3);
    expect((await (await request.get('/api/status')).json()).stream.generation).toBe(
      state.stream.generation,
    );
    const reports = await (await request.get('/api/viewer-diagnostics')).json();
    expect(reports.length).toBeGreaterThan(0);
    expect(reports[0].seeks).toBeLessThanOrEqual(2);
  } finally {
    await context.close();
    await request.post('/api/stop', { headers, data: {} });
  }
});
