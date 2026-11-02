import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

test('source-quality MPEG-TS AAC plays in the browser and keeps both audio tracks available', async ({
  page,
  request,
}) => {
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing, {
      timeout: 60000,
    })
    .toBe(false);
  const fixture = await mediaFixture(24, { width: 320, height: 180, container: 'mpegts' });
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'browser-adts-aac-fixture';
  const name = 'Prueba de audio AAC con cabeceras ADTS';
  const boot = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': boot.token };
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
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
    await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
    const player = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    await expect(player).toBeVisible();
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).local.phase, {
        timeout: 30000,
      })
      .toBe('live');
    await expect
      .poll(
        () => player.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
        { timeout: 15000 },
      )
      .toBeGreaterThan(0.5);
    const current = (await (await request.get('/api/status')).json()).local;
    expect(current.encoder).toBe('copy');
    expect(current.playback.audioTracks).toHaveLength(2);
    await page.getByLabel('Audio local', { exact: true }).selectOption('2');
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).local.playback.audio)
      .toBe(2);
    await expect
      .poll(
        () => player.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
        { timeout: 10000 },
      )
      .toBeGreaterThan(2);
    expect((await (await request.get('/api/status')).json()).local.generation).toBe(
      current.generation,
    );
    expect(
      await player.locator('video').evaluate((video: HTMLVideoElement) => video.error),
    ).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await request.post('/api/local/stop', { headers, data: {} });
    db.prepare('DELETE FROM channels_fts WHERE rowid=?').run(row.lastInsertRowid);
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});
