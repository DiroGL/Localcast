import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

for (const persistent of [false, true])
  test(`failed downloads preserve the player and tracks: ${persistent ? 'manual retry after limit' : 'automatic recovery'}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(90000);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing, {
        timeout: 60000,
      })
      .toBe(false);
    const fixture = await mediaFixture(60, { width: 320, height: 180, audioCodec: 'eac3' });
    const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
    const id = 'browser-recovery';
    const boot = await (await request.get('/api/bootstrap')).json();
    const headers = { 'X-Localcast-Token': boot.token };
    const state = async () => (await (await request.get('/api/status')).json()).local;
    try {
      db.prepare(
        'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
      ).run(id, 'Recovery fixture', 'Test', fixture.url, 'vod', 'movies', id);
      await request.post('/api/local/start', { headers, data: { id, position: 5 } });
      await expect.poll(async () => (await state()).phase, { timeout: 30000 }).toBe('live');
      await request.post('/api/local/control', { headers, data: { audio: 2, subtitle: 3 } });
      const generation = (await state()).generation;
      let failed = 0;
      await mockCatalogImages(page);
      const pattern = persistent ? '**/local/*/master.m3u8' : `**/local/${generation}/master.m3u8`;
      await page.route(pattern, async (route) => {
        failed++;
        await route.fulfill({ status: 404, body: 'Not found' });
      });
      await page.goto('/');
      const video = page.locator('video[aria-label="Reproducción local"]');
      await video.waitFor({ state: 'attached' });
      const original = await video.elementHandle();
      await video.evaluate((v: HTMLVideoElement) => {
        v.volume = 0.37;
      });
      await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
      if (persistent) {
        await expect(page.getByText(/^E106\b/)).toBeVisible({ timeout: 45000 });
        await page.unroute(pattern);
        await page
          .getByRole('dialog', { name: 'Ver yo · reproductor local' })
          .getByRole('button', { name: 'Reintentar', exact: true })
          .click();
      }
      await expect
        .poll(
          async () => {
            const s = await state();
            return s.phase === 'live' && s.generation !== generation;
          },
          { timeout: 45000 },
        )
        .toBe(true);
      expect(failed).toBeGreaterThan(0);
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20000 })
        .toBeGreaterThan(1);
      expect(await video.evaluate((v, previous) => v === previous, original)).toBe(true);
      expect(await video.evaluate((v: HTMLVideoElement) => v.volume)).toBeCloseTo(0.37);
      const recovered = await state();
      expect(recovered.playback.offset).toBeCloseTo(5);
      expect(recovered.playback.audio).toBe(2);
      expect(recovered.playback.subtitle).toBe(3);
      expect(recovered.playback.compatible).toBe(false);
    } finally {
      await request.post('/api/local/stop', { headers });
      db.prepare('DELETE FROM channels WHERE id=?').run(id);
      db.close();
      await fixture.close();
    }
  });
