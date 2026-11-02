import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

for (const scenario of ['play', 'network-error', 'incompatible-output'] as const) {
  test(`automatic local compatibility: ${scenario}`, async ({ page, request }) => {
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing, {
        timeout: 60000,
      })
      .toBe(false);
    const fixture = await mediaFixture(30, {
      width: 640,
      height: 360,
      videoCodec: 'mpeg2video',
      container: 'mpegts',
    });
    const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
    const id = 'browser-local-mpeg2';
    const name = 'Canal de prueba MPEG-2';
    const boot = await (await request.get('/api/bootstrap')).json();
    const headers = { 'X-Localcast-Token': boot.token };
    const switches: unknown[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/api/local/control') && req.method() === 'POST') {
        const input = req.postDataJSON();
        if (input.compatible) switches.push(input);
      }
    });
    const row = db
      .prepare(
        'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
      )
      .run(id, name, 'Prueba técnica', fixture.url, 'live', 'tv', name);
    db.prepare('INSERT INTO channels_fts(rowid,name,group_name) VALUES(?,?,?)').run(
      row.lastInsertRowid,
      name,
      'Prueba técnica',
    );
    try {
      await mockCatalogImages(page);
      if (scenario !== 'play')
        await page.route('**/local/*/master.m3u8', async (route) => {
          if (scenario === 'network-error') {
            await route.fulfill({ status: 404, body: 'Not found' });
          } else if (switches.length) {
            const response = await route.fetch();
            await route.fulfill({
              response,
              body: (await response.text()).replace(/CODECS="[^"]*"/g, 'CODECS="avc1.FFFFFF"'),
            });
          } else await route.continue();
        });
      await page.goto('/');
      await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
      await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
      const player = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
      const video = await player.locator('video').elementHandle();
      if (scenario !== 'play') {
        await expect(
          player.getByText(
            scenario === 'network-error'
              ? 'No se pudo reproducir la fuente. Comprueba la conexión o vuelve a intentarlo.'
              : 'El navegador tampoco pudo reproducir esta fuente en modo compatible.',
          ),
        ).toBeVisible({ timeout: 30000 });
        const state = (await (await request.get('/api/status')).json()).local;
        await page.waitForTimeout(1500);
        expect(switches).toHaveLength(scenario === 'network-error' ? 0 : 1);
        expect(state.playback.compatible).toBe(scenario !== 'network-error');
        expect((await (await request.get('/api/status')).json()).local.generation).toBe(
          state.generation,
        );
        return;
      }
      await expect(
        player.getByText('Modo compatible · resolución fuente · vídeo convertido a H.264', {
          exact: false,
        }),
      ).toBeVisible();
      await expect
        .poll(
          () =>
            player
              .locator('video')
              .evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames),
          { timeout: 20000 },
        )
        .toBeGreaterThan(5);
      await expect
        .poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(1);
      expect(await player.locator('video').evaluate((v, previous) => v === previous, video)).toBe(
        true,
      );
      const status = await (await request.get('/api/status')).json();
      expect(switches).toHaveLength(1);
      expect(status.local.playback.compatible).toBe(true);
      expect(status.local.variants).toHaveLength(1);
      expect(status.local.variants[0].height).toBe(360);
      expect(status.stream.phase).toBe('idle');
      expect(status.firewall.enabled).toBe(false);
      expect(await player.locator('video').evaluate((v: HTMLVideoElement) => v.error)).toBeNull();
      await page.getByLabel('Audio local', { exact: true }).selectOption('2');
      await expect
        .poll(async () => (await (await request.get('/api/status')).json()).local.playback.audio)
        .toBe(2);
      expect((await (await request.get('/api/status')).json()).local.generation).toBe(
        status.local.generation,
      );
      expect(switches).toHaveLength(1);
      await expect(player.getByRole('button', { name: 'Probar modo compatible' })).toHaveCount(0);
    } finally {
      await request.post('/api/local/stop', { headers, data: {} });
      db.prepare('DELETE FROM channels_fts WHERE rowid=?').run(row.lastInsertRowid);
      db.prepare('DELETE FROM channels WHERE id=?').run(id);
      db.close();
      await fixture.close();
    }
  });
}
