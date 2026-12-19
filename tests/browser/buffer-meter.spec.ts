import { test, expect, type Page } from '@playwright/test';
import { admin, broadcast, pause, watch } from './viewer-meter';

/**
 * The player's bar shows how much video is loaded ahead: in the web viewer and in the television
 * page, with the same figure the video element reports.
 */
const loaded = (page: Page) =>
  page.locator('video').evaluate((video: HTMLVideoElement) => {
    for (let i = 0; i < video.buffered.length; i++)
      if (
        video.buffered.start(i) <= video.currentTime + 0.5 &&
        video.buffered.end(i) > video.currentTime
      )
        return video.buffered.end(i) - video.currentTime;
    return 0;
  });

for (const [name, television] of [
  ['web viewer', false],
  ['television page', true],
] as const) {
  test(`${name}: the bar shows the seconds of video loaded`, async ({ browser, request }) => {
    test.setTimeout(180000);
    const headers = await admin(request);
    const status = await broadcast(request, headers, { mode: 'long' });
    const url = new URL(status.viewerUrl);
    if (television) url.searchParams.set('tv', '1');
    const device = await watch(browser, url.toString());
    try {
      await pause(8);
      // The controls hide on their own: any movement brings them back.
      await device.page.locator('video').hover({ force: true });
      const meter = device.page.getByRole('meter', { name: 'Búfer cargado' });
      await expect(meter).toBeVisible();
      await expect(meter).toContainText(/Búfer [1-9]\d* s/);
      await expect
        .poll(async () => {
          await device.page.locator('video').hover({ force: true });
          const shown = Number((await meter.textContent())!.match(/(\d+) s/)![1]);
          return Math.abs((await loaded(device.page)) - shown);
        })
        .toBeLessThanOrEqual(2.5);
      await device.page.screenshot({
        path: `artifacts/buffer-meter-${television ? 'tv' : 'web'}.png`,
      });
      // On a narrow phone the figure stays on screen and nothing is pushed out of the bar.
      await device.page.setViewportSize({ width: 375, height: 740 });
      await device.page.locator('video').hover({ force: true });
      await expect(meter).toBeVisible();
      const right = await device.page
        .getByRole('button', { name: 'Pantalla completa' })
        .evaluate((button) => button.getBoundingClientRect().right);
      expect(right).toBeLessThanOrEqual(375);
      await device.page.screenshot({
        path: `artifacts/buffer-meter-${television ? 'tv' : 'web'}-phone.png`,
      });
    } finally {
      await device.context.close();
      await request.post('/api/stop', { headers, data: {} }).catch(() => {});
      await request.post('/api/settings', { headers, data: { bufferMode: 'auto' } });
    }
  });
}
