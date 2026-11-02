import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { capture } from '../../packages/streaming/src/process.js';
import { mediaPaths } from '../../packages/streaming/src/media.js';
import { DatabaseSync } from 'node:sqlite';
import { mediaFixture } from '../helpers/media-fixture.js';

test('viewer HTML is visible on a television even without JavaScript or module support', async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    userAgent:
      'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/53.0.2785.34 Safari/537.36 WebAppManager',
  });
  const page = await context.newPage();
  try {
    await page.goto('http://127.0.0.1:3110/ver');
    await expect(page.getByRole('heading', { name: 'Localcast', exact: true })).toBeVisible();
    await expect(page.getByText('Conectando con el servidor…', { exact: true })).toBeVisible();
    await expect(page.locator('script[type="module"]')).toHaveCount(0);
    expect((await request.get('/viewer/viewer.js')).status()).toBe(200);
    expect((await request.get('/viewer/hls.min.js')).status()).toBe(200);
    const desktop = await request.get('/ver');
    expect(await desktop.text()).toContain('type="module"');
    expect(desktop.headers().vary).toBe('User-Agent');
    await page.screenshot({ path: 'artifacts/tv-html-compatible.png' });
  } finally {
    await context.close();
  }
});

test('Pixel keeps the original interface and falls back to HTTP polling without EventSource', async ({
  browser,
  request,
}) => {
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 17; Pixel 7 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36',
  });
  await context.addInitScript(() => {
    Object.defineProperty(window, 'EventSource', { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  const errors: string[] = [];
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
    await expect(page.locator('script[type="module"]')).toHaveCount(1);
    await expect(page.locator('.viewer-footer')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Carta de ajuste', exact: true })).toBeVisible();
    const play = page.getByRole('button', { name: 'Reproducir emisión' });
    if (await play.isVisible()) await play.click();
    await expect
      .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime), {
        timeout: 30000,
      })
      .toBeGreaterThan(0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
    await page.screenshot({ path: 'artifacts/pixel-viewer-compatible.png' });
    await request.post('/api/stop', { headers, data: {} });
  } finally {
    await context.close();
    await request.post('/api/stop', { headers, data: {} });
  }
});

test('LG joining a running movie plays continuously without seeking repeatedly or reopening the source', async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const fixture = await mediaFixture(100);
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'lg-late-vod-fixture';
  db.prepare(
    'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
  ).run(id, 'Prueba LG', 'Prueba', fixture.url, 'vod', 'movies', 'Prueba LG');
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Web0S; SmartTV) Chrome/38.0.2125.122',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await request.post('/api/settings', {
      headers,
      data: { ...bootstrap.settings, encoder: 'libx264', maxHeight: 480 },
    });
    await request.post('/api/start', { headers, data: { id } });
    await expect
      .poll(
        async () => {
          const s = (await (await request.get('/api/status')).json()).stream;
          return s.phase === 'live' && s.playback.position >= 22;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    const state = await (await request.get('/api/status')).json();
    expect(state.stream.playback.encodedUntil - state.stream.playback.position).toBeLessThan(8);
    const originalRequests = fixture.requests();
    await page.goto(state.viewerUrl + '?tv=2');
    const play = page.getByRole('button', { name: 'Reproducir emisión' });
    if (await play.isVisible()) await play.click({ timeout: 1500 }).catch(() => {});
    await expect
      .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 35000,
      })
      .toBeGreaterThan(0.5);
    const progression = await page.locator('video').evaluate(async (v: HTMLVideoElement) => {
      let seeks = 0;
      const seeking = () => seeks++;
      v.addEventListener('seeking', seeking);
      const before = v.getVideoPlaybackQuality().totalVideoFrames;
      const time = v.currentTime;
      await new Promise((done) => setTimeout(done, 8000));
      v.removeEventListener('seeking', seeking);
      return {
        frames: v.getVideoPlaybackQuality().totalVideoFrames - before,
        elapsed: v.currentTime - time,
        seeks,
      };
    });
    expect(progression.frames).toBeGreaterThan(80);
    expect(progression.elapsed).toBeGreaterThan(5);
    expect(progression.seeks).toBeLessThanOrEqual(2);
    expect(fixture.requests()).toBe(originalRequests);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await request.post('/api/stop', { headers, data: {} });
    await request.post('/api/settings', { headers, data: bootstrap.settings });
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});

test('LG 2016 profile carries H264 video and selected AAC audio in the same local MPEG-TS segments', async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/38.0.2125.122 Safari/537.36 WebAppManager',
  });
  await context.addInitScript(() => {
    // Runtime APIs introduced after Chromium 38 must be supplied by the legacy bundle.
    for (const [object, key] of [
      [Object, 'entries'],
      [Uint8Array, 'from'],
      [String.prototype, 'startsWith'],
      [String.prototype, 'includes'],
    ] as const)
      Object.defineProperty(object, key, { value: undefined, configurable: true, writable: true });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await request.post('/api/demo', { headers, data: {} });
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).stream.phase, {
        timeout: 60000,
      })
      .toBe('live');
    const state = await (await request.get('/api/status')).json();
    const base = 'http://127.0.0.1:3111';
    const url = `/tv/${state.stream.generation}/a0/index.m3u8`;
    const response = await request.get(base + url, { timeout: 40000 });
    expect(response.status()).toBe(200);
    const manifest = await response.text();
    expect(manifest).not.toContain('#EXT-X-MEDIA:');
    expect(manifest).not.toContain('.tmp');
    const segment = manifest.split(/\r?\n/).find((line) => line.endsWith('.ts'))!;
    expect(segment).toBeTruthy();
    const info = JSON.parse(
      await capture(
        mediaPaths(resolve('.')).ffprobe,
        ['-v', 'error', '-show_streams', '-of', 'json', base + url.replace('index.m3u8', segment)],
        { timeout: 12000 },
      ),
    );
    expect(
      info.streams.some((stream: { codec_name: string }) => stream.codec_name === 'h264'),
    ).toBe(true);
    expect(info.streams.some((stream: { codec_name: string }) => stream.codec_name === 'aac')).toBe(
      true,
    );
    expect(
      (await request.get(base + `/relay/${state.stream.generation}/720p/index.m3u8`)).status(),
    ).toBe(404);
    await page.goto(state.viewerUrl + '?tv=2');
    const play = page.getByRole('button', { name: 'Reproducir emisión' });
    if (await play.isVisible()) await play.click({ timeout: 1500 }).catch(() => {});
    await expect
      .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime), {
        timeout: 30000,
      })
      .toBeGreaterThan(0.5);
    await expect(page.getByLabel('Calidad')).toContainText('720p');
    await expect(page.getByLabel('Calidad')).toBeEnabled();
    expect((await (await request.get('/api/status')).json()).stream.generation).toBe(
      state.stream.generation,
    );
    expect(errors).toEqual([]);
    await page.screenshot({ path: 'artifacts/lg-compatible-av.png' });
  } finally {
    await context.close();
    await request.post('/api/stop', { headers, data: {} });
  }
});
