import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

test('sparse subtitle output survives a pause and resumes beyond the stall timeout', async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing, {
      timeout: 60000,
    })
    .toBe(false);
  const fixture = await mediaFixture(120, {
    subtitleInterval: 60,
    audioCodec: 'eac3',
    width: 320,
    height: 180,
  });
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'sparse-subtitle-pause';
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const current = async () => (await (await request.get('/api/status')).json()).local;
  try {
    db.prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    ).run(id, 'Sparse synthetic source', 'Test', fixture.url, 'vod', 'movies', id);
    await request.post('/api/local/start', { headers, data: { id } });
    await expect.poll(async () => (await current()).phase, { timeout: 30000 }).toBe('live');
    const generation = (await current()).generation;
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    const video = dialog.locator('video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(1);
    await dialog.locator('.managed-player').hover();
    await dialog.getByRole('button', { name: 'Pausar reproducción local' }).click();
    await expect.poll(async () => (await current()).playback?.paused).toBe(true);
    await page.waitForTimeout(5000);
    await dialog.getByRole('button', { name: 'Reanudar reproducción local' }).click();
    await expect.poll(async () => (await current()).playback?.paused).toBe(false);
    await page.waitForTimeout(35000);
    const state = await current();
    expect(state.phase).toBe('live');
    expect(state.generation).toBe(generation);
    expect(state.playback.paused).toBe(false);
    expect(await video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(25);
  } finally {
    await request.post('/api/local/stop', { headers });
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});

test('local player stays private; shared controls switch audio, subtitles and position for viewers', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(300000);
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing, {
      timeout: 60000,
    })
    .toBe(false);
  const fixture = await mediaFixture();
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'browser-vod-fixture';
  const name = 'Película técnica de prueba';
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const current = async () => (await request.get('/api/status')).json();
  const row = db
    .prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    )
    .run(id, name, 'Prueba local', fixture.url, 'vod', 'movies', name);
  db.prepare('INSERT INTO channels_fts(rowid,name,group_name) VALUES(?,?,?)').run(
    row.lastInsertRowid,
    name,
    'Prueba local',
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const viewer = await browser.newPage();
  try {
    await request.post('/api/settings', {
      headers,
      data: { ...bootstrap.settings, encoder: 'libx264', maxHeight: 480 },
    });
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
    await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await current()).local.phase, { timeout: 60000 }).toBe('live');
    const privateState = await current();
    expect(privateState.stream.phase).toBe('idle');
    expect(privateState.firewall.enabled).toBe(false);
    expect(privateState.viewerUrl).toBeNull();
    await expect
      .poll(
        () => dialog.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
        { timeout: 25000 },
      )
      .toBeGreaterThan(0.5);
    await page.getByLabel('Audio local', { exact: true }).selectOption('2');
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.local.phase === 'live' && s.local.playback.audio === 2;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await page.getByLabel('Subtítulos locales').selectOption('3');
    expect((await current()).local.generation).toBe(privateState.local.generation);
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.local.phase === 'live' && s.local.playback.subtitle === 3;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await expect
      .poll(
        () =>
          dialog
            .locator('video')
            .evaluate((video: HTMLVideoElement) =>
              Array.from(video.textTracks).some(
                (track) => track.mode === 'showing' && (track.cues?.length ?? 0) > 0,
              ),
            ),
        { timeout: 20000 },
      )
      .toBe(true);
    await dialog.locator('.managed-player').hover();
    await page.getByLabel('Posición local', { exact: true }).fill('25');
    await dialog.getByRole('button', { name: 'Ir a 00:25' }).click();
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.local.phase === 'live' && s.local.playback.offset === 25;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await page.screenshot({ path: 'artifacts/reproductor-local.png' });
    await dialog.locator('.managed-player').hover();
    await dialog.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
    await dialog.locator('.managed-player').hover();
    await dialog.getByRole('button', { name: 'Pausar reproducción local' }).click();
    await expect.poll(async () => (await current()).local.playback.paused).toBe(true);
    const pausedTime = await dialog
      .locator('video')
      .evaluate((video: HTMLVideoElement) => video.currentTime);
    await expect
      .poll(() => dialog.locator('video').evaluate((video: HTMLVideoElement) => video.paused))
      .toBe(true);
    // Keep the actual browser paused beyond the engine's 25-second stall limit.
    await page.waitForTimeout(32000);
    expect((await current()).local.phase).toBe('live');
    expect((await current()).local.playback.paused).toBe(true);
    expect(
      await dialog.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
    ).toBeCloseTo(pausedTime, 0);
    expect((await current()).local.playback.encodedUntil).toBeGreaterThan(25);
    await dialog.getByRole('button', { name: 'Reanudar reproducción local' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: 'artifacts/reproductor-local-mobile.png' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Cerrar reproductor local' }).click();
    await expect(dialog).not.toBeVisible();
    expect((await current()).local.phase).toBe('idle');
    expect((await current()).firewall.enabled).toBe(false);
    const bookmark = (mode: 'local' | 'stream' = 'local') =>
      page.evaluate(
        ({ key, mode }) =>
          Number(
            (localStorage.getItem(key)?.split(',')[mode === 'local' ? 0 : 1] ?? '').replace(
              /v$/,
              '',
            ),
          ),
        { key: `localcast-progress:${id}`, mode },
      );
    await expect.poll(() => bookmark()).toBeGreaterThanOrEqual(25);
    await page.reload();
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
    await expect(page.locator('.watch-progress.in-progress')).toContainText('Pendiente · 00:');
    const saved = await bookmark();
    await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
    const resume = page.getByRole('dialog', { name: '¿Continuar la reproducción?' });
    await expect(resume).toContainText('Te quedaste en');
    await resume.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect((await current()).local.phase).toBe('idle');
    expect(await bookmark()).toBe(saved);
    await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
    await resume.getByRole('button', { name: /^Continuar desde/ }).click();
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.local.phase === 'live' && s.local.playback.offset === saved;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await page.getByRole('button', { name: 'Cerrar reproductor local' }).click();
    await expect(dialog).not.toBeVisible();
    await expect.poll(async () => (await current()).local.phase).toBe('idle');
    const localSaved = await bookmark();
    await page.getByRole('button', { name: `Emitir ${name}`, exact: true }).click();
    await expect(resume).not.toBeVisible();
    await expect.poll(async () => (await current()).stream.phase, { timeout: 60000 }).toBe('live');
    expect((await current()).stream.playback.offset).toBe(0);
    await expect.poll(() => bookmark('stream')).toBeGreaterThanOrEqual(2);
    expect(await bookmark()).toBe(localSaved);
    await page.getByRole('button', { name: 'Detener emisión', exact: true }).click();
    await expect.poll(async () => (await current()).stream.phase).toBe('idle');
    const emittedFrom = await bookmark('stream');
    await expect(page.locator('.watch-progress.local-progress.in-progress')).toContainText(
      'Ver yo · Pendiente',
    );
    await expect(page.locator('.watch-progress.stream-progress.in-progress')).toContainText(
      'Emitir · Pendiente',
    );
    await expect(page.locator('.watch-progress.stream-progress')).toHaveCSS(
      'color',
      'rgb(216, 189, 255)',
    );
    await page.getByRole('button', { name: `Emitir ${name}`, exact: true }).click();
    await expect(resume).toContainText('para todos');
    await resume.getByRole('button', { name: /^Continuar desde/ }).click();
    await expect.poll(async () => (await current()).stream.phase, { timeout: 60000 }).toBe('live');
    const state = await current();
    expect(state.stream.playback.offset).toBe(emittedFrom);
    await viewer.goto(state.viewerUrl);
    await expect(viewer.locator('video')).toHaveJSProperty('controls', false);
    await expect(viewer.locator('.player-time')).toHaveCount(0);
    await viewer.locator('.managed-player').hover();
    await expect(viewer.getByRole('slider', { name: 'Volumen' })).toHaveCount(1);
    await expect(viewer.locator('.player-seek')).toHaveCount(0);
    await expect
      .poll(
        () => viewer.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime),
        { timeout: 25000 },
      )
      .toBeGreaterThan(0.5);
    await viewer.locator('video').evaluate((video: HTMLVideoElement) => {
      video.pause();
      video.playbackRate = 0.5;
    });
    await expect
      .poll(() =>
        viewer
          .locator('video')
          .evaluate((video: HTMLVideoElement) => !video.paused && video.playbackRate === 1),
      )
      .toBe(true);
    await page.getByLabel('Audio de emisión').selectOption('2');
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.stream.phase === 'live' && s.stream.playback.audio === 2;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await page.getByLabel('Subtítulos de emisión').selectOption('3');
    expect((await current()).stream.generation).toBe(state.stream.generation);
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.stream.phase === 'live' && s.stream.playback.subtitle === 3;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await expect
      .poll(
        () =>
          viewer
            .locator('video')
            .evaluate((video: HTMLVideoElement) =>
              Array.from(video.textTracks).some(
                (track) => track.mode === 'showing' && (track.cues?.length ?? 0) > 0,
              ),
            ),
        { timeout: 20000 },
      )
      .toBe(true);
    const next = (await current()).stream.generation;
    const viewerVideo = await viewer.locator('video').elementHandle();
    const previousSource = await viewer.locator('video').getAttribute('src');
    await page.getByRole('button', { name: '+30 s' }).click();
    await expect
      .poll(
        async () => {
          const s = await current();
          return (
            s.stream.phase === 'live' &&
            s.stream.generation !== next &&
            s.stream.playback.offset >= 30 &&
            s.stream.playback.audio === 2 &&
            s.stream.playback.subtitle === 3
          );
        },
        { timeout: 60000 },
      )
      .toBe(true);
    const publicState = await (await request.get('http://127.0.0.1:3111/view-api/status')).json();
    await expect.poll(() => viewer.locator('video').getAttribute('src')).not.toBe(previousSource);
    await expect
      .poll(() => viewer.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 20000,
      })
      .toBeGreaterThan(0.5);
    expect(
      await viewer.locator('video').evaluate((v, original) => v === original, viewerVideo),
    ).toBe(true);
    expect(publicState).not.toHaveProperty('local');
    expect(JSON.stringify(publicState)).not.toContain(fixture.url);
    expect((await request.get('http://127.0.0.1:3111/api/local/start')).status()).toBe(404);
    const forwardOffset = (await current()).stream.playback.offset;
    await page.getByRole('button', { name: '−30 s' }).click();
    await expect
      .poll(
        async () => {
          const s = await current();
          return s.stream.phase === 'live' && s.stream.playback.offset < forwardOffset;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    const sharedGeneration = (await current()).stream.generation;
    const streamBeforeLocal = await bookmark('stream');
    await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
    await resume.getByRole('button', { name: 'Empezar de cero', exact: true }).click();
    await expect.poll(async () => (await current()).local.phase, { timeout: 60000 }).toBe('live');
    expect((await current()).local.playback.offset).toBe(0);
    expect((await current()).stream.generation).toBe(sharedGeneration);
    await expect.poll(() => bookmark()).toBeGreaterThanOrEqual(1);
    await expect.poll(() => bookmark('stream')).toBeGreaterThan(streamBeforeLocal);
    await page.getByRole('button', { name: 'Cerrar reproductor local' }).click();
    await expect(dialog).not.toBeVisible();
    expect((await current()).stream.phase).toBe('live');
    expect((await current()).firewall.enabled).toBe(true);
    const completion = await request.post('/api/control', { headers, data: { seek: 76 } });
    expect(completion.ok()).toBe(true);
    await expect(page.locator('.watch-progress.stream-progress.watched')).toHaveText(
      'Emitir · Visto',
      { timeout: 60000 },
    );
    await page.screenshot({ path: 'artifacts/controles-emision.png' });
    await page.getByRole('button', { name: 'Detener emisión', exact: true }).click();
    await expect.poll(async () => (await current()).stream.phase).toBe('idle');
    await page.reload();
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
    await expect(page.locator('.watch-progress.stream-progress.watched')).toHaveText(
      'Emitir · Visto',
    );
    await expect(page.locator('.watch-progress.local-progress.in-progress')).toContainText(
      'Ver yo · Pendiente',
    );
    expect(errors).toEqual([]);
  } finally {
    await viewer.close();
    await request.post('/api/local/stop', { headers, data: {} });
    await request.post('/api/stop', { headers, data: {} });
    await request.post('/api/settings', { headers, data: bootstrap.settings });
    db.prepare('DELETE FROM channels_fts WHERE rowid=?').run(row.lastInsertRowid);
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});

test('local source quality ignores broadcast resolution and waits through a network stall without jumping ahead', async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing, {
      timeout: 60000,
    })
    .toBe(false);
  const fixture = await mediaFixture(60, { width: 1280, height: 720, fps: 30, keyframeSeconds: 3 });
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'local-source-stall';
  db.prepare(
    'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
  ).run(id, 'Fuente original', 'Prueba', fixture.url, 'vod', 'movies', 'Fuente original');
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  let release: (() => void) | undefined;
  try {
    await request.post('/api/settings', {
      headers,
      data: { ...bootstrap.settings, maxHeight: 360 },
    });
    await request.post('/api/local/start', { headers, data: { id } });
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).local.phase, {
        timeout: 30000,
      })
      .toBe('live');
    const state = (await (await request.get('/api/status')).json()).local;
    expect(state.encoder).toBe('copy');
    expect(state.variants.map((variant: { height: number }) => variant.height)).toEqual([720]);
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    const video = dialog.locator('video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20000 })
      .toBeGreaterThan(1);
    await expect(video).toHaveJSProperty('videoWidth', 1280);
    await expect(video).toHaveJSProperty('videoHeight', 720);
    await expect(dialog.getByRole('combobox', { name: 'Calidad' })).toBeDisabled();
    const gate = new Promise<void>((done) => {
      release = done;
    });
    let blocked = 0;
    await page.route('**/local/*/720p/*.m4s', async (route) => {
      blocked++;
      await gate;
      await route.continue().catch(() => {});
    });
    const measure = video.evaluate(async (v: HTMLVideoElement) => {
      let previous = v.currentTime;
      const jumps: number[] = [];
      const seeking = () => jumps.push(v.currentTime - previous);
      v.addEventListener('seeking', seeking);
      const interval = setInterval(() => {
        previous = v.currentTime;
      }, 50);
      await new Promise((done) => setTimeout(done, 23000));
      clearInterval(interval);
      v.removeEventListener('seeking', seeking);
      return { jumps, rate: v.playbackRate, time: v.currentTime };
    });
    await expect.poll(() => blocked, { timeout: 10000 }).toBeGreaterThan(0);
    await page.waitForTimeout(16000);
    const stalled = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
    release();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 12000 })
      .toBeGreaterThan(stalled + 2);
    const result = await measure;
    const afterStall = (await (await request.get('/api/status')).json()).local;
    expect(afterStall.generation).toBe(state.generation);
    expect(afterStall.encoder).toBe('copy');
    expect(afterStall.playback.compatible).toBe(false);
    expect(result.rate).toBe(1);
    expect(result.jumps.filter((jump) => Math.abs(jump) > 0.3)).toEqual([]);
  } finally {
    release?.();
    await page.unrouteAll({ behavior: 'wait' });
    await request.post('/api/local/stop', { headers, data: {} });
    await request.post('/api/settings', { headers, data: bootstrap.settings });
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});

for (const rejection of ['AbortError', 'NotAllowedError']) {
  test(`play rejection ${rejection} shows a gesture notice only for policy denial`, async ({
    page,
    request,
  }) => {
    const fixture = await mediaFixture(20, { width: 320, height: 180 });
    const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
    const id = `play-rejection-${rejection}`;
    const bootstrap = await (await request.get('/api/bootstrap')).json();
    const headers = { 'X-Localcast-Token': bootstrap.token };
    try {
      db.prepare(
        'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
      ).run(id, id, 'Test', fixture.url, 'vod', 'movies', id);
      await page.addInitScript((name) => {
        const original = HTMLMediaElement.prototype.play;
        (window as any).testPlayRejection = name;
        (window as any).testPlayAttempts = 0;
        HTMLMediaElement.prototype.play = function () {
          (window as any).testPlayAttempts++;
          const error = (window as any).testPlayRejection;
          if (error) {
            this.autoplay = false;
            this.pause();
          }
          return error
            ? Promise.reject(new DOMException('Synthetic playback rejection', error))
            : original.call(this);
        };
      }, rejection);
      await request.post('/api/local/start', { headers, data: { id } });
      await expect
        .poll(async () => (await (await request.get('/api/status')).json()).local.phase)
        .toBe('live');
      await mockCatalogImages(page);
      await page.goto('/');
      await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
      await expect
        .poll(() => page.evaluate(() => (window as any).testPlayAttempts))
        .toBeGreaterThan(0);
      const notice = page.getByText(
        'Tu navegador necesita una pulsación para reproducir con sonido.',
        { exact: true },
      );
      if (rejection === 'NotAllowedError') await expect(notice).toBeVisible();
      else await expect(notice).toHaveCount(0);
      await page.evaluate(() => {
        (window as any).testPlayRejection = null;
      });
    } finally {
      await request.post('/api/local/stop', { headers });
      db.prepare('DELETE FROM channels WHERE id=?').run(id);
      db.close();
      await fixture.close();
    }
  });
}

test('a loading pause cannot turn into a user pause and block the next generation', async ({
  page,
  request,
}) => {
  const fixture = await mediaFixture(40, { width: 320, height: 180 });
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'loading-pause-race';
  const boot = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': boot.token };
  const current = async () => (await (await request.get('/api/status')).json()).local;
  try {
    db.prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    ).run(id, id, 'Test', fixture.url, 'vod', 'movies', id);
    await request.post('/api/local/start', { headers, data: { id } });
    await expect.poll(async () => (await current()).phase).toBe('live');
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
    const video = page.locator('.local-player-modal video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.5);
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    // A pause from MSE/source replacement has no explicit control command.
    await expect(video).toHaveJSProperty('paused', true);
    await page.waitForTimeout(500);
    expect((await current()).playback.paused).toBe(false);
    await request.post('/api/local/control', { headers, data: { seek: 25 } });
    await expect
      .poll(async () => {
        const state = await current();
        return state.phase === 'live' && state.playback.offset === 25;
      })
      .toBe(true);
    await expect(video).toHaveJSProperty('paused', false);
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.5);
    expect((await current()).playback.paused).toBe(false);
  } finally {
    await request.post('/api/local/stop', { headers });
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});

test('30-second buttons resume after an interrupted play without a second click', async ({
  page,
  request,
}) => {
  test.setTimeout(180000);
  const fixture = await mediaFixture(100, { width: 320, height: 180 });
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'skip-button-abort';
  db.prepare('DELETE FROM channels WHERE id=?').run(id);
  const boot = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': boot.token };
  const current = async () => (await (await request.get('/api/status')).json()).local;
  try {
    db.prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    ).run(id, id, 'Test', fixture.url, 'vod', 'movies', id);
    await page.addInitScript(() => {
      (window as any).interruptNextPlay = false;
      const original = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if ((window as any).interruptNextPlay) {
          (window as any).interruptNextPlay = false;
          this.autoplay = false;
          this.pause();
          return Promise.reject(
            new DOMException('Source replacement interrupted playback', 'AbortError'),
          );
        }
        return original.call(this);
      };
    });
    await request.post('/api/local/start', { headers, data: { id } });
    await expect.poll(async () => (await current()).phase).toBe('live');
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    const video = dialog.locator('video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.5);
    for (const direction of ['Adelantar', 'Retroceder', 'Adelantar', 'Adelantar']) {
      const generation = (await current()).generation;
      await page.evaluate(() => {
        (window as any).interruptNextPlay = true;
      });
      await dialog.locator('.managed-player').hover();
      await dialog
        .getByRole('button', { name: `${direction} 30 segundos en local`, exact: true })
        .click();
      await expect
        .poll(async () => {
          const state = await current();
          return state.phase === 'live' && state.generation !== generation;
        })
        .toBe(true);
      await expect(video).toHaveJSProperty('paused', false);
      const before = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(before + 0.5);
      expect((await current()).playback.paused).toBe(false);
    }
    await dialog.locator('.managed-player').hover();
    await dialog.getByRole('button', { name: 'Pausar reproducción local' }).click();
    await expect.poll(async () => (await current()).playback.paused).toBe(true);
    await expect(video).toHaveJSProperty('paused', true);
    const pausedGeneration = (await current()).generation;
    await dialog.locator('.managed-player').hover();
    await dialog
      .getByRole('button', { name: 'Retroceder 30 segundos en local', exact: true })
      .click();
    await expect
      .poll(async () => {
        const state = await current();
        return state.phase === 'live' && state.generation !== pausedGeneration;
      })
      .toBe(true);
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
      .toBeGreaterThanOrEqual(2);
    await expect(video).toHaveJSProperty('paused', true);
    expect((await current()).playback.paused).toBe(true);
  } finally {
    await request.post('/api/local/stop', { headers });
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});
