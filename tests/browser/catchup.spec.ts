import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

test('catchup navigation, EPG, manual time, private playback and shared playback use only a local provider', async ({
  page,
  request,
}) => {
  test.setTimeout(300000);
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing)
    .toBe(false);
  const before = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': before.token };
  const fixture = await mediaFixture(90, { width: 640, height: 360 });
  const start = Math.floor(Date.now() / 60000) * 60 - 3600;
  const end = start + 120;
  const received: string[] = [];
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://local.invalid');
    received.push(
      u.pathname + (u.searchParams.get('action') ? ':' + u.searchParams.get('action') : ''),
    );
    if (u.pathname.startsWith('/timeshift/')) {
      res.writeHead(302, { Location: fixture.url });
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (u.pathname !== '/player_api.php') {
      res.writeHead(404);
      res.end('{}');
      return;
    }
    if (
      u.searchParams.get('username') !== 'fixture-user' ||
      u.searchParams.get('password') !== 'fixture-password'
    ) {
      res.writeHead(403);
      res.end('{}');
      return;
    }
    switch (u.searchParams.get('action')) {
      case 'get_live_streams':
        res.end(
          JSON.stringify([
            { stream_id: 157, tv_archive: 1, tv_archive_duration: 3 },
            { stream_id: 158, tv_archive: 1, tv_archive_duration: 3 },
            { stream_id: 159, tv_archive: 0, tv_archive_duration: 0 },
          ]),
        );
        break;
      case 'get_simple_data_table':
        res.end(
          JSON.stringify({
            epg_listings:
              u.searchParams.get('stream_id') === '158'
                ? []
                : [
                    {
                      title: Buffer.from('Programa sintético en diferido').toString('base64'),
                      description: Buffer.from('Guía de prueba local').toString('base64'),
                      start_timestamp: start,
                      stop_timestamp: end,
                      has_archive: 1,
                    },
                    {
                      title: 'Programa futuro',
                      start_timestamp: end + 86400,
                      stop_timestamp: end + 90000,
                      has_archive: 1,
                    },
                  ],
          }),
        );
        break;
      default:
        res.end(JSON.stringify({ server_info: { timezone: 'Europe/Madrid' } }));
    }
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No test provider');
  const base = `http://127.0.0.1:${address.port}`;
  let saved = '';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const playlist =
      '#EXTM3U\n' +
      [
        [157, 'Canal con guía'],
        [158, 'Canal sin guía'],
        [159, 'Solo directo'],
      ]
        .map(
          ([id, name]) =>
            `#EXTINF:-1 group-title="Pruebas",${name}\n${base}/live/fixture-user/fixture-password/${id}.ts\n`,
        )
        .join('');
    const uploaded = await request.post('/api/playlists/upload?filename=catchup-fixture.m3u', {
      headers,
      data: playlist,
    });
    expect(uploaded.status()).toBe(202);
    saved = (await uploaded.json()).filename;
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing)
      .toBe(false);
    await request.post('/api/settings', {
      headers,
      data: { hideAdult: false, encoder: 'libx264', maxHeight: 360 },
    });
    await mockCatalogImages(page);
    await page.goto('/');
    await expect(page.locator('.local-player-modal video')).toHaveCount(1);
    const originalVideo = await page.locator('.local-player-modal video').elementHandle();
    await page.getByRole('button', { name: 'Catch up', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Canales en diferido', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Ver programas de Canal con guía' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ver programas de Solo directo' })).toHaveCount(
      0,
    );
    expect(received.some((p) => p.startsWith('/timeshift/'))).toBe(false);
    const channels = await (await request.get('/api/catchup/channels')).json();
    expect(channels).toHaveLength(2);
    expect(JSON.stringify(channels)).not.toMatch(/fixture-user|fixture-password|\/live\//);
    const tab = page.getByRole('button', { name: /^Catch up/ });
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: 'artifacts/catchup-channels.png', fullPage: true });
    await page.getByRole('button', { name: 'Ver programas de Canal con guía' }).click();
    await expect(
      page.getByRole('heading', { name: 'Programa sintético en diferido', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Programa futuro' })).toHaveCount(0);
    await page.getByLabel('Fecha de los programas').selectOption({ index: 1 });
    await expect(
      page.getByRole('button', { name: 'Ver yo Programa sintético en diferido' }),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(page.locator('.sidebar')).not.toBeInViewport();
    await page.screenshot({
      path: 'artifacts/catchup-mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(tab).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: 'artifacts/catchup-guide.png', fullPage: true });
    await page.getByRole('button', { name: 'Ver yo Programa sintético en diferido' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    await expect(dialog).toBeVisible();
    const status = async () => (await request.get('/api/status')).json();
    await expect.poll(async () => (await status()).local.phase, { timeout: 60000 }).toBe('live');
    await expect
      .poll(() => dialog.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 30000,
      })
      .toBeGreaterThan(0.5);
    const local = (await status()).local;
    expect(local.playback.duration).toBe(120);
    expect(local.playback.seekable).toBe(true);
    expect((await status()).stream.phase).toBe('idle');
    expect((await status()).firewall.enabled).toBe(false);
    expect(
      await dialog
        .locator('video')
        .evaluate((video, original) => video === original, originalVideo),
    ).toBe(true);
    await dialog.locator('video').evaluate((video: HTMLVideoElement) => {
      video.volume = 0.35;
    });
    let controlRequests = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/api/local/control')) controlRequests++;
    });
    const target = await dialog
      .locator('video')
      .evaluate((video: HTMLVideoElement) => Math.ceil(video.buffered.start(0) + 0.5));
    await dialog.locator('.managed-player').hover();
    await page.getByLabel('Posición local', { exact: true }).fill(String(target));
    const progress = page.waitForResponse(
      (r) => r.url().endsWith('/api/local/progress') && r.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: /^Ir a / }).click();
    await progress;
    expect((await status()).local.generation).toBe(local.generation);
    expect(controlRequests).toBe(0);
    await request.post('/api/local/control', { headers, data: { seek: 61 } });
    await expect
      .poll(
        async () => {
          const s = await status();
          return s.local.phase === 'live' && s.local.playback.offset === 61;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await expect
      .poll(
        () => dialog.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
        { timeout: 15000 },
      )
      .toBeGreaterThan(0.5);
    expect(
      await dialog
        .locator('video')
        .evaluate((video, original) => video === original, originalVideo),
    ).toBe(true);
    await expect(dialog.locator('video')).toHaveJSProperty('volume', 0.35);
    const dates = received
      .filter((p) => p.startsWith('/timeshift/'))
      .map((p) => p.split('/').at(-2));
    expect(new Set(dates).size).toBe(2);
    await request.post('/api/local/stop', { headers });
    await page.reload();
    await page.getByRole('button', { name: /^Catch up/ }).click();
    await page.getByRole('button', { name: 'Ver programas de Canal con guía' }).click();
    await page.getByRole('button', { name: 'Emitir Programa sintético en diferido' }).click();
    await expect.poll(async () => (await status()).stream.phase, { timeout: 60000 }).toBe('live');
    expect((await status()).stream.channel.catchup).toBeTruthy();
    expect((await status()).viewerUrls.length).toBeGreaterThan(0);
    const viewer = await request.get((await status()).viewerUrls[0].url);
    expect(viewer.status()).toBe(200);
    expect(JSON.stringify(await status())).not.toMatch(/fixture-user|fixture-password|timeshift\//);
    await request.post('/api/stop', { headers });
    await page.getByRole('button', { name: 'Todos los canales' }).click();
    await page.getByRole('button', { name: 'Ver programas de Canal sin guía' }).click();
    await expect(
      page.getByText('No hay programas disponibles en esta selección.', { exact: false }),
    ).toBeVisible();
    await page.getByText('Elegir fecha y hora manualmente', { exact: true }).click();
    await page.getByLabel('Duración en minutos').fill('720');
    await page
      .locator('.catchup-manual')
      .getByRole('button', { name: 'Ver yo', exact: true })
      .click();
    await expect(page.locator('.catchup-manual [role="alert"]')).toBeVisible();
    const denied = await request.post('/api/local/start', {
      headers,
      data: { id: `catchup:${channels[0].id}:1:2` },
    });
    expect(denied.status()).toBe(400);
    expect(errors).toEqual([]);
    await page.screenshot({ path: 'artifacts/catchup-desktop.png', fullPage: true });
  } finally {
    await request.post('/api/local/stop', { headers });
    await request.post('/api/stop', { headers });
    await request.post('/api/settings', { headers, data: before.settings });
    if (before.stats.source) {
      await request.post('/api/import', { headers, data: { filename: before.stats.source } });
      await expect
        .poll(async () => (await (await request.get('/api/status')).json()).importing, {
          timeout: 60000,
        })
        .toBe(false);
    }
    if (saved) {
      const folder = resolve('runtime/test-3110/data/playlists');
      const file = resolve(folder, saved);
      if (!file.startsWith(folder + sep)) throw Error('Unsafe test path');
      await rm(file, { force: true });
    }
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await fixture.close();
  }
});
