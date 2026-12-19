import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog } from '../../packages/catalog/src/index.js';

test('an open panel says Localcast is closed and comes back by itself after a restart', async ({
  page,
}) => {
  const url = 'http://127.0.0.1:3126';
  const runtime = resolve('runtime');
  const directory = resolve(runtime, 'test-3126');
  if (!directory.startsWith(runtime + sep)) throw new Error('Unsafe test path');
  await mkdir(resolve(directory, 'data/playlists'), { recursive: true });
  const source = resolve(directory, 'data/playlists/reconnect-fixture.m3u');
  await writeFile(
    source,
    '#EXTM3U\n#EXTINF:-1,Canal de vuelta\nhttps://example.invalid/live/test.ts\n',
  );
  const catalog = new Catalog(resolve(directory, 'data/catalog.db'));
  try {
    await catalog.import(source);
  } finally {
    catalog.close();
  }
  let child: ChildProcess | undefined;
  const start = async () => {
    child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', resolve('dist/apps/server/src/index.js')],
      {
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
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
          return (await page.request.get(url + '/api/health', { timeout: 1000 })).ok();
        } catch {
          return false;
        }
      })
      .toBe(true);
  };
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise<void>((done) => child!.once('exit', () => done()));
    child.kill();
    await gone;
  };
  try {
    await start();
    await page.goto(url);
    const search = page.getByRole('searchbox', { name: 'Buscar contenido' });
    await expect(search).toBeVisible();
    const closed = page.getByRole('heading', { name: 'Localcast está cerrado.' });
    const loadedBefore = () => page.evaluate(() => performance.timeOrigin);
    const first = await loadedBefore();

    await stop();
    await expect(closed).toBeVisible();

    await start();
    await expect(closed).toBeHidden({ timeout: 15000 });
    await expect(search).toBeVisible();
    // The restarted server has another token, so the panel has to load again.
    expect(await loadedBefore()).toBeGreaterThan(first);
    await expect(page.getByText('E303')).toHaveCount(0);
  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
