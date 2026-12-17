import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog } from '../../packages/catalog/src/index.js';
import { mockCatalogImages } from './images.js';

test('the active remote playlist refreshes once per server start, independently of browser tabs and reloads', async ({
  browser,
}) => {
  const runtime = resolve('runtime');
  const directory = await mkdtemp(resolve(runtime, 'test-startup-'));
  const folder = resolve(directory, 'runtime/test-3126/data/playlists');
  await mkdir(folder, { recursive: true });
  const file = resolve(folder, 'active.m3u');
  const playlist = (name: string) =>
    `#EXTM3U\n#EXTINF:-1 group-title="Películas",${name}\nhttps://example.invalid/movie/test.mp4\n`;
  const requests: string[] = [];
  let pending: ServerResponse | undefined;
  let hold = true;
  let content = playlist('Catálogo actualizado al arrancar');
  const provider = createServer((req, res) => {
    requests.push(req.url!);
    if (hold) pending = res;
    else res.end(content);
  });
  await new Promise<void>((ready) => provider.listen(0, '127.0.0.1', ready));
  const address = provider.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  const providerUrl = `http://127.0.0.1:${address.port}`;
  const adminUrl = 'http://127.0.0.1:3126';
  const context = await browser.newContext();
  let child: ChildProcess | undefined;

  const boot = async () => (await context.request.get(adminUrl + '/api/bootstrap')).json();
  const settled = async () => {
    await expect.poll(async () => (await boot()).status.importing).toBe(false);
  };
  const start = async () => {
    child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', resolve('dist/apps/server/src/index.js')],
      {
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          LOCALCAST_STORAGE_DIR: directory,
          LOCALCAST_TEST: '1',
          LOCALCAST_AUTO_EXIT: '0',
          LOCALCAST_ADMIN_PORT: '3126',
          LOCALCAST_VIEWER_PORT: '3127',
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
  };
  const stop = async () => {
    const { token } = await boot();
    await context.request.post(adminUrl + '/api/shutdown', {
      headers: { 'X-Localcast-Token': token },
      data: {},
    });
    await expect.poll(() => child!.exitCode).toBe(0);
    child = undefined;
  };
  try {
    await writeFile(file, playlist('Catálogo guardado'));
    await writeFile(
      file + '.source.json',
      JSON.stringify({ url: providerUrl + '/active?token=private-test-token' }),
    );
    await writeFile(resolve(folder, 'unused.m3u'), playlist('Lista sin seleccionar'));
    await writeFile(
      resolve(folder, 'unused.m3u.source.json'),
      JSON.stringify({ url: providerUrl + '/unused' }),
    );
    await writeFile(resolve(folder, 'local.m3u'), playlist('Lista local'));
    const catalog = new Catalog(resolve(folder, '../catalog.db'));
    try {
      await catalog.import(file);
    } finally {
      catalog.close();
    }

    // The download starts before any browser panel has been opened.
    await start();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests).toEqual(['/active?token=private-test-token']);
    const starting = await boot();
    expect(starting.status.importing).toBe(true);
    const blocked = await context.request.post(adminUrl + '/api/import', {
      headers: { 'X-Localcast-Token': starting.token },
      data: { filename: 'active.m3u' },
    });
    expect(blocked.status()).toBe(400);
    await expect.poll(() => pending !== undefined).toBe(true);
    hold = false;
    pending!.end(content);
    await settled();
    expect(await readFile(file, 'utf8')).toBe(content);
    expect((await boot()).stats.source).toBe('active.m3u');

    let page = await context.newPage();
    await mockCatalogImages(page);
    await page.goto(adminUrl);
    await page
      .getByRole('searchbox', { name: 'Buscar contenido' })
      .fill('Catálogo actualizado al arrancar');
    await expect(
      page.getByRole('button', { name: 'Ver yo Catálogo actualizado al arrancar', exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    const second = await context.newPage();
    await mockCatalogImages(second);
    await second.goto(adminUrl);
    await expect(second.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    await page.close();
    await second.close();
    page = await context.newPage();
    await mockCatalogImages(page);
    await page.goto(adminUrl);
    await expect(page.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    expect(requests).toHaveLength(1);
    await page.close();

    // A new application process performs exactly one new download.
    await stop();
    content = playlist('Segunda apertura');
    await start();
    await expect.poll(() => requests.length).toBe(2);
    await settled();
    expect(await readFile(file, 'utf8')).toBe(content);
    const successful = await boot();

    // A failed automatic update leaves the previous file/catalog available and does not retry on reload.
    await stop();
    content = '<html>Acceso denegado</html>';
    await start();
    await expect.poll(() => requests.length).toBe(3);
    await settled();
    const failed = await boot();
    expect(failed.status.importError).toContain('No se pudo actualizar la lista al iniciar');
    expect(failed.status.importError).toContain('E712');
    expect(failed.stats.importedAt).toBe(successful.stats.importedAt);
    expect(await readFile(file, 'utf8')).toBe(playlist('Segunda apertura'));
    page = await context.newPage();
    await mockCatalogImages(page);
    await page.goto(adminUrl);
    await expect(
      page.getByText('No se pudo actualizar la lista al iniciar.', { exact: false }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    expect(requests).toHaveLength(3);
    await page.close();

    // A later manual update remains available; selecting a local list disables remote startup downloads.
    content = playlist('Recuperado manualmente');
    const headers = { 'X-Localcast-Token': failed.token };
    expect(
      (
        await context.request.post(adminUrl + '/api/import', {
          headers,
          data: { filename: 'active.m3u' },
        })
      ).status(),
    ).toBe(202);
    await settled();
    expect(requests).toHaveLength(4);
    expect((await boot()).status.importError).toBeNull();
    expect(
      (
        await context.request.post(adminUrl + '/api/import', {
          headers,
          data: { filename: 'local.m3u' },
        })
      ).status(),
    ).toBe(202);
    await settled();
    await stop();
    await start();
    await settled();
    expect((await boot()).stats.source).toBe('local.m3u');
    expect(requests).toEqual(Array(4).fill('/active?token=private-test-token'));
    await stop();
  } finally {
    pending?.end();
    await context.close();
    if (child && child.exitCode === null) {
      child.kill();
      await new Promise<void>((ready) => child!.once('exit', () => ready()));
    }
    provider.closeAllConnections();
    await new Promise<void>((ready) => provider.close(() => ready()));
    if (!directory.startsWith(runtime + sep)) throw new Error('Unsafe test path');
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
