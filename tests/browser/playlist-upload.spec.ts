import { test, expect } from '@playwright/test';
import { readFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { createServer, type ServerResponse } from 'node:http';
import { mockCatalogImages } from './images.js';

test('a local M3U can be selected, validated and imported without replacing the original file', async ({
  page,
  request,
  baseURL,
}) => {
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing)
    .toBe(false);
  const before = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': before.token };
  const name = 'Importación desde el navegador';
  let saved = '';
  try {
    const forbidden = await request.post('/api/playlists/upload?filename=blocked.m3u', {
      data: '#EXTM3U',
    });
    expect(forbidden.status()).toBe(403);
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Seleccionar archivo M3U', exact: true }),
    ).toBeVisible();
    await page.getByLabel('Archivo M3U', { exact: true }).setInputFiles({
      name: 'invalid.m3u',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('#EXTM3U\nNo hay entradas válidas'),
    });
    await expect(page.getByRole('status')).toContainText(
      'E712 · La descarga no contiene una lista M3U válida.',
    );
    const unchanged = await (await request.get('/api/bootstrap')).json();
    expect(unchanged.stats.source).toBe(before.stats.source);
    expect(unchanged.stats.total).toBe(before.stats.total);
    const imported = page.waitForResponse(
      (response) => response.url().includes('/api/playlists/upload') && response.status() === 202,
    );
    await page.getByLabel('Archivo M3U', { exact: true }).setInputFiles({
      name: 'mi-lista.m3u',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(
        `#EXTM3U\n#EXTINF:-1 group-title="Películas",${name}\nhttps://example.invalid/movie/test.mp4\n`,
      ),
    });
    saved = (await (await imported).json()).filename;
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing)
      .toBe(false);
    await expect(page.getByLabel('Archivo de origen')).toHaveValue(saved);
    await page.reload();
    await expect(page.getByRole('searchbox', { name: 'Buscar contenido' })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
    await expect(page.getByRole('button', { name: `Ver yo ${name}`, exact: true })).toBeVisible();
    const boot = await (await request.get('/api/bootstrap')).json();
    expect(boot.stats.total).toBe(1);
    expect(boot.stats.source).toBe(saved);
    if (before.stats.source) expect(boot.playlists).toContain(before.stats.source);
    expect(boot.status.stream.phase).toBe('idle');
    expect(boot.status.local.phase).toBe('idle');
  } finally {
    if (before.stats.source) {
      await request.post('/api/import', { headers, data: { filename: before.stats.source } });
      await expect
        .poll(async () => (await (await request.get('/api/status')).json()).importing, {
          timeout: 60000,
        })
        .toBe(false);
    }
    if (saved) {
      const folder = resolve(`runtime/test-${new URL(baseURL!).port}/data/playlists`);
      const file = resolve(folder, saved);
      if (!file.startsWith(folder + sep)) throw new Error('Unsafe test path');
      await rm(file, { force: true });
    }
  }
});

test('a long M3U link downloads on the server and imports automatically, preserving the catalog on failure', async ({
  page,
  request,
  baseURL,
}) => {
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing)
    .toBe(false);
  const before = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': before.token };
  const name = 'Película importada desde enlace';
  const query =
    '/get.php?username=private-user&password=private-password&token=' + 'a'.repeat(24000);
  const received: string[] = [];
  let pending: ServerResponse | undefined;
  const server = createServer({ maxHeaderSize: 128 * 1024 }, (req, res) => {
    received.push(req.url!);
    if (req.url === query) pending = res;
    else res.end('<html>Acceso denegado</html>');
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  const base = `http://127.0.0.1:${address.port}`;
  let saved = '';
  try {
    expect(
      (await request.post('/api/playlists/download', { data: { url: base + query } })).status(),
    ).toBe(403);
    expect(received).toEqual([]);
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
    const input = page.getByLabel('Enlace de la lista M3U', { exact: true });
    const button = page.getByRole('button', { name: 'Descargar e importar', exact: true });
    await expect(button).toBeDisabled();
    await input.fill(base + '/invalid');
    await button.click();
    await expect(page.getByRole('status')).toContainText(
      'E712 · La descarga no contiene una lista M3U válida.',
    );
    const unchanged = await (await request.get('/api/bootstrap')).json();
    expect(unchanged.stats.source).toBe(before.stats.source);
    expect(unchanged.stats.total).toBe(before.stats.total);
    await expect(input).toHaveValue(base + '/invalid');

    await page.setViewportSize({ width: 320, height: 800 });
    await input.fill(base + query);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const imported = page.waitForResponse(
      (r) => r.url().endsWith('/api/playlists/download') && r.status() === 202,
    );
    await button.click();
    await expect(
      page.getByRole('button', { name: 'Descargando lista…', exact: true }),
    ).toBeVisible();
    await expect(input).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'Seleccionar archivo M3U', exact: true }),
    ).toBeDisabled();
    await expect.poll(() => pending !== undefined).toBe(true);
    expect(
      (
        await request.post('/api/playlists/download', { headers, data: { url: base + '/invalid' } })
      ).status(),
    ).toBe(400);
    expect(received).toEqual(['/invalid', query]);
    pending!.end(
      `#EXTM3U\n#EXTINF:-1 group-title="Películas",${name}\nhttps://example.invalid/movie/test.mp4\n`,
    );
    saved = (await (await imported).json()).filename;
    expect(saved).toMatch(/^Lista-enlace-[a-f0-9]+\.m3u$/);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing)
      .toBe(false);
    await expect(input).toHaveValue(base + query);
    await expect(page.getByText('Enlace guardado', { exact: true })).toBeVisible();
    await expect(button).toBeDisabled();
    expect(
      await input.evaluate((element) => element.getBoundingClientRect().height),
    ).toBeLessThanOrEqual(64);
    await expect(page.getByLabel('Archivo de origen')).toHaveValue(saved);
    await page.reload();
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(name);
    await expect(page.getByRole('button', { name: `Ver yo ${name}`, exact: true })).toBeVisible();
    const after = await (await request.get('/api/bootstrap')).json();
    expect(after.stats.total).toBe(1);
    expect(after.stats.source).toBe(saved);
    expect(after.status.stream.phase).toBe('idle');
    expect(after.status.local.phase).toBe('idle');

    // After a reload the saved source is enough: no link is pasted again.
    await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
    await expect(input).toHaveValue(base + query);
    await expect(page.getByText('Enlace guardado', { exact: true })).toBeVisible();
    const sourceResponse = await request.get(
      `/api/playlists/source?filename=${encodeURIComponent(saved)}`,
    );
    expect(sourceResponse.headers()['cache-control']).toBe('no-store');
    expect((await sourceResponse.json()).url).toBe(base + query);
    if (before.stats.source) {
      await page.getByLabel('Archivo de origen').selectOption(before.stats.source);
      await expect(input).toBeEnabled();
      await expect(input).toHaveValue('');
      await expect(page.getByText('Enlace guardado', { exact: true })).not.toBeVisible();
      await page.getByLabel('Archivo de origen').selectOption(saved);
      await expect(input).toHaveValue(base + query);
      await expect(page.getByText('Enlace guardado', { exact: true })).toBeVisible();
    }
    await input.fill(base + '/edited');
    await expect(page.getByText('Enlace sin guardar', { exact: true })).toBeVisible();
    await expect(page.getByText('Enlace guardado', { exact: true })).not.toBeVisible();
    await expect(button).toBeEnabled();
    await input.fill(base + query);
    await expect(page.getByText('Enlace guardado', { exact: true })).toBeVisible();
    await page
      .locator('.settings-section')
      .filter({ has: page.getByRole('heading', { name: 'Tu lista de contenido' }) })
      .screenshot({ path: 'artifacts/lista-enlace-guardado-mobile.png' });
    pending = undefined;
    const refreshed = page.waitForResponse(
      (r) => r.url().endsWith('/api/import') && r.status() === 202,
    );
    await page.getByRole('button', { name: 'Actualizar catálogo', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Actualizando catálogo', exact: true }),
    ).toBeVisible();
    await expect.poll(() => pending !== undefined).toBe(true);
    expect(received.filter((url) => url === query)).toHaveLength(2);
    const updatedName = 'Película nueva tras actualizar el enlace';
    const updatedContent = `#EXTM3U\n#EXTINF:-1 group-title="Películas",${updatedName}\nhttps://example.invalid/movie/updated.mp4\n`;
    pending!.end(updatedContent);
    await refreshed;
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing)
      .toBe(false);
    await expect(page.getByLabel('Archivo de origen')).toHaveValue(saved);
    const file = resolve(`runtime/test-${new URL(baseURL!).port}/data/playlists`, saved);
    expect(await readFile(file, 'utf8')).toBe(updatedContent);
    expect(JSON.parse(await readFile(file + '.source.json', 'utf8')).url).toBe(base + query);
    const refreshedBoot = await (await request.get('/api/bootstrap')).json();
    expect(refreshedBoot.stats.source).toBe(saved);
    expect(refreshedBoot.playlists).toEqual(after.playlists);

    // An invalid refresh leaves both the saved file and catalog from the last success intact.
    pending = undefined;
    await page.getByRole('button', { name: 'Actualizar catálogo', exact: true }).click();
    await expect.poll(() => pending !== undefined).toBe(true);
    pending!.end('<html>Acceso denegado</html>');
    await expect(page.getByRole('status')).toContainText(
      'E712 · La descarga no contiene una lista M3U válida.',
    );
    expect(await readFile(file, 'utf8')).toBe(updatedContent);
    const failedBoot = await (await request.get('/api/bootstrap')).json();
    expect(failedBoot.stats.importedAt).toBe(refreshedBoot.stats.importedAt);
    expect(failedBoot.stats.source).toBe(saved);
    await page.reload();
    await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(updatedName);
    await expect(
      page.getByRole('button', { name: `Ver yo ${updatedName}`, exact: true }),
    ).toBeVisible();
  } finally {
    pending?.end();
    server.closeAllConnections();
    await new Promise<void>((ready) => server.close(() => ready()));
    if (before.stats.source) {
      await request.post('/api/import', { headers, data: { filename: before.stats.source } });
      await expect
        .poll(async () => (await (await request.get('/api/status')).json()).importing, {
          timeout: 60000,
        })
        .toBe(false);
    }
    if (saved) {
      const folder = resolve(`runtime/test-${new URL(baseURL!).port}/data/playlists`);
      const file = resolve(folder, saved);
      if (!file.startsWith(folder + sep)) throw new Error('Unsafe test path');
      await rm(file, { force: true });
      await rm(file + '.source.json', { force: true });
    }
  }
});
