import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Catalog } from '../../packages/catalog/src/index.js';

test('reload and background panels stay alive; closing the last panel stops emission even with a viewer connected', async ({
  browser,
}) => {
  const adminUrl = 'http://127.0.0.1:3124';
  const viewerUrl = 'http://127.0.0.1:3125';
  const runtime = resolve('runtime');
  const directory = resolve(runtime, 'test-3124');
  if (!directory.startsWith(runtime + sep)) throw new Error('Unsafe test path');
  await mkdir(resolve(directory, 'data/playlists'), { recursive: true });
  const source = resolve(directory, 'data/playlists/lifecycle-fixture.m3u');
  await writeFile(
    source,
    '#EXTM3U\n#EXTINF:-1,Prueba de cierre\nhttps://example.invalid/live/test.ts\n',
  );
  const catalog = new Catalog(resolve(directory, 'data/catalog.db'));
  try {
    await catalog.import(source);
  } finally {
    catalog.close();
  }
  await writeFile(
    resolve(directory, 'data/settings.json'),
    JSON.stringify({
      networkAddress: '127.0.0.1',
      encoder: 'libx264',
      maxHeight: 360,
      sourceMode: 'auto',
      preset: 'balanced',
      hideAdult: false,
    }),
  );
  let child: ChildProcess | undefined;
  const context = await browser.newContext();
  try {
    child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', resolve('dist/apps/server/src/index.js')],
      {
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          LOCALCAST_TEST: '1',
          LOCALCAST_AUTO_EXIT: '1',
          LOCALCAST_PANEL_GRACE_MS: '1000',
          LOCALCAST_ADMIN_PORT: '3124',
          LOCALCAST_VIEWER_PORT: '3125',
          LOCALCAST_TEST_INTERFACES: '127.0.0.1',
        },
      },
    );
    await expect
      .poll(async () => {
        try {
          return (await context.request.get(adminUrl + '/api/health', { timeout: 1000 })).ok();
        } catch {
          return false;
        }
      })
      .toBe(true);
    const first = await context.newPage();
    await first.goto(adminUrl);
    await expect(first.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    let second = await context.newPage();
    await second.goto(adminUrl);
    await expect(second.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    const boot = await (await context.request.get(adminUrl + '/api/bootstrap')).json();
    const headers = { 'X-Localcast-Token': boot.token };
    await expect
      .poll(
        async () =>
          (await (await context.request.get(adminUrl + '/api/bootstrap')).json()).media.available,
      )
      .toBe(true);
    const started = await context.request.post(adminUrl + '/api/demo', { headers, data: {} });
    expect(started.status()).toBe(202);
    await expect
      .poll(
        async () =>
          (await (await context.request.get(adminUrl + '/api/status')).json()).stream.phase,
        { timeout: 60000 },
      )
      .toBe('live');
    const viewer = await context.newPage();
    await viewer.goto(viewerUrl + '/ver');
    await expect(viewer.locator('video')).toBeVisible();
    const generation = (await (await context.request.get(adminUrl + '/api/status')).json()).stream
      .generation;

    await first.reload();
    await expect(first.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    await second.close();
    await first.waitForTimeout(1200); // The other panel is in the background while the viewer is open.
    expect(child.exitCode).toBeNull();
    expect(
      (await (await context.request.get(adminUrl + '/api/status')).json()).stream.generation,
    ).toBe(generation);

    await first.close();
    await delay(200);
    second = await context.newPage();
    await second.goto(adminUrl);
    await expect(second.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    await second.waitForTimeout(1200);
    expect(child.exitCode).toBeNull();
    expect(
      (await (await context.request.get(adminUrl + '/api/status')).json()).stream.generation,
    ).toBe(generation);

    await second.close();
    await expect.poll(() => child!.exitCode, { timeout: 15000 }).toBe(0);
    await expect
      .poll(async () => {
        try {
          await context.request.get(viewerUrl + '/view-api/status', { timeout: 1000 });
          return false;
        } catch {
          return true;
        }
      })
      .toBe(true);
  } finally {
    await context.close();
    if (child && child.exitCode === null) {
      child.kill();
      await new Promise<void>((ready) => child!.once('exit', () => ready()));
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
