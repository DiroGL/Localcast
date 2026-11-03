import { test, expect } from '@playwright/test';
import { mockCatalogImages } from './images.js';

test('catalog, search, favorites and mobile layout use local requests only', async ({
  page,
  request,
}) => {
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing, {
      timeout: 60000,
    })
    .toBe(false);
  const errors: string[] = [],
    external: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1:') && request.resourceType() !== 'image')
      external.push(request.url());
  });
  await mockCatalogImages(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'TV', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navegación principal' })).toHaveCount(1);
  await expect(page.locator('.sidebar nav')).toHaveCount(0);
  await expect(page.locator('.workspace, .privacy-note, .category-overview')).toHaveCount(0);
  await expect(page.locator('.main-search')).toHaveCSS('height', '44px');
  const heroBackground = await page
    .locator('.library-hero')
    .evaluate((element) => getComputedStyle(element).backgroundImage);
  const heroUrl = heroBackground.match(/url\("([^"]+)"\)/)?.[1];
  expect(heroUrl).toBeTruthy();
  const heroAsset = await request.get(heroUrl!);
  expect(heroAsset.ok()).toBe(true);
  expect(heroAsset.headers()['content-type']).toContain('image/');
  await expect(page.locator('.channel-card').first()).toBeVisible({ timeout: 60000 });
  await page.getByLabel('Ordenar contenido').selectOption('source');
  await expect(page.locator('.catalog-image img').first()).toBeVisible();
  await expect(page.locator('.catalog-image img').first()).toHaveAttribute(
    'referrerpolicy',
    'no-referrer',
  );
  await page.screenshot({ path: 'artifacts/panel-desktop.png', fullPage: false });
  // The catalog scrolls while the broadcast controls remain reachable, even on short screens.
  const broadcast = page.getByRole('complementary', { name: 'Tu emisión' });
  const rightColumn = page.locator('.right-column');
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 1024, height: 560 },
    { width: 900, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect
      .poll(() => rightColumn.evaluate((element) => element.getBoundingClientRect().top))
      .toBe(0);
    expect(await rightColumn.evaluate((element) => element.clientHeight)).toBe(viewport.height);
    await broadcast.locator('.broadcast-tip').scrollIntoViewIfNeeded();
    await expect(broadcast.locator('.broadcast-tip')).toBeInViewport();
    await page.getByRole('region', { name: 'Asistente de Localcast' }).scrollIntoViewIfNeeded();
    await expect(page.getByLabel('Pregunta al asistente')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const query = page.getByRole('searchbox', { name: 'Buscar contenido' });
  await query.fill('zzzzzznonexistentlocalcast');
  await expect(page.getByRole('heading', { name: 'Nada por aquí, de momento.' })).toBeVisible();
  await query.fill('');
  const first = page.locator('.channel-card').first();
  await expect(first).toBeVisible();
  const favorite = first.locator('.favorite-button');
  const initially = (await favorite.getAttribute('class'))?.includes('is-favorite');
  await favorite.click();
  await expect(favorite).toHaveClass(initially ? 'favorite-button ' : /is-favorite/);
  await favorite.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Abrir menú' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: 'artifacts/panel-mobile.png',
    fullPage: false,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Abrir menú' }).click();
  await expect(page.getByRole('textbox', { name: 'Filtrar carpetas' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar menú' }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(
    page
      .getByRole('navigation', { name: 'Navegación principal' })
      .getByRole('button', { name: /^Favoritos/ }),
  ).toBeInViewport();
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Todo bajo control.' })).toBeVisible();
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('loopback synthetic broadcast supports adaptive playback and shuts its port on stop', async ({
  page,
  browser,
  request,
}) => {
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const original = bootstrap.settings;
  const settings = { ...original, encoder: 'libx264', maxHeight: 720 };
  await request.post('/api/settings', { headers, data: settings });
  try {
    const start = await request.post('/api/demo', { headers, data: {} });
    expect(start.status()).toBe(202);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).stream.phase, {
        timeout: 60000,
      })
      .toBe('live');
    const live = await (await request.get('/api/status')).json();
    expect(live.viewerUrl).toBe('http://127.0.0.1:3111/ver');
    expect(live.viewerUrls).toHaveLength(2);
    const otherInterface = await (
      await request.get('http://127.0.0.2:3111/view-api/status')
    ).json();
    expect(otherInterface.stream.generation).toBe(live.stream.generation);
    expect(live.stream.variants.length).toBe(3);
    await page.goto(live.viewerUrl);
    await expect(page.getByRole('heading', { name: 'Carta de ajuste' })).toBeVisible();
    const play = page.getByRole('button', { name: 'Reproducir emisión' });
    if (await play.isVisible().catch(() => false)) await play.click();
    await expect
      .poll(
        async () => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
        { timeout: 35000 },
      )
      .toBeGreaterThan(0.5);
    await page.locator('.managed-player').hover();
    await expect(page.getByLabel('Calidad')).toContainText('720p');
    await page.getByRole('slider', { name: 'Volumen' }).fill('0.35');
    await expect(page.locator('video')).toHaveJSProperty('volume', 0.35);
    await page.mouse.move(0, 0);
    await expect(page.locator('.player-chrome')).toHaveCSS('opacity', '0');
    await expect(page.locator('.player-details')).toHaveCSS('opacity', '0');
    await page.locator('.managed-player').hover();
    await expect(page.locator('.player-chrome')).toHaveCSS('opacity', '1');
    await page.getByRole('button', { name: 'Ir al directo' }).click();
    await page.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
    expect((await (await request.get('/api/status')).json()).stream.generation).toBe(
      live.stream.generation,
    );
    await page.getByLabel('Calidad').selectOption({ label: '360p' });
    await expect(page.getByLabel('Calidad')).toHaveValue('0');
    await expect
      .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.videoHeight), {
        timeout: 20000,
      })
      .toBe(360);
    await page.locator('.managed-player').hover();
    await page.getByLabel('Calidad').selectOption('-1');
    await expect
      .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.videoHeight), {
        timeout: 30000,
      })
      .toBeGreaterThanOrEqual(480);
    const network = await page.context().newCDPSession(page);
    await network.send('Network.enable');
    await network.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 50,
      downloadThroughput: 130000,
      uploadThroughput: 1000000,
    });
    await expect
      .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.videoHeight), {
        timeout: 40000,
      })
      .toBe(360);
    await network.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await network.detach();
    await page.screenshot({ path: 'artifacts/reproductor.png', fullPage: false });
    const second = await browser.newPage();
    await second.goto(live.viewerUrl);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).viewers)
      .toBe(2);
    expect((await (await request.get('/api/status')).json()).stream.generation).toBe(
      live.stream.generation,
    );
    const inaccessible = await request.get('http://127.0.0.1:3111/api/bootstrap');
    expect(inaccessible.status()).toBe(404);
    const privateData = await (await request.get('http://127.0.0.1:3111/view-api/status')).text();
    expect(privateData).not.toContain('invalid.localcast');
    expect(privateData).not.toContain('token');
    await second.close();
    await request.post('/api/stop', { headers, data: {} });
    const stopped = await (await request.get('/api/status')).json();
    expect(stopped.stream.phase).toBe('idle');
    expect(stopped.firewall.enabled).toBe(false);
    expect(stopped.viewerUrl).toBeNull();
    await expect(async () => {
      await request.get('http://127.0.0.1:3111/ver', { timeout: 2000 });
    }).rejects.toThrow();
    await expect(async () => {
      await request.get('http://127.0.0.2:3111/ver', { timeout: 2000 });
    }).rejects.toThrow();
  } finally {
    await request.post('/api/stop', { headers, data: {} });
    await request.post('/api/settings', { headers, data: original });
  }
});

test('control API rejects missing tokens, foreign origins and DNS rebinding hosts', async ({
  request,
}) => {
  expect((await request.post('/api/stop', { data: {} })).status()).toBe(403);
  expect(
    (
      await request.get('/api/bootstrap', { headers: { Origin: 'https://foreign.invalid' } })
    ).status(),
  ).toBe(403);
  expect(
    (await request.get('/api/bootstrap', { headers: { Host: 'foreign.invalid:3110' } })).status(),
  ).toBe(403);
  const catalog = await (await request.get('/api/catalog')).json();
  expect(catalog.items[0]).not.toHaveProperty('url');
  expect(catalog.items[0]).not.toHaveProperty('referer');
});
