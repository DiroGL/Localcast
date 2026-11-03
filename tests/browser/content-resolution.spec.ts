import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog } from '../../packages/catalog/src/index.js';

const base = 'http://127.0.0.1:3140';
let directory: string, child: ChildProcess;
test.beforeAll(async () => {
  directory = await mkdtemp(resolve('runtime', 'test-title-browser-'));
  const data = resolve(directory, 'runtime/test-3140/data');
  await mkdir(resolve(data, 'playlists'), { recursive: true });
  const list = resolve(data, 'playlists/library.m3u');
  const entries = [
    ['CINE', 'La bola negra (2025) (4K)', 'movie'],
    ['CINE', 'La bola negra (2025) HD', 'movie'],
    ['CINE', 'La bola negra 2 (2026)', 'movie'],
    ['CINE', '1917 (2019)', 'movie'],
    ['TV', 'La 1 HD', 'live'],
  ];
  await writeFile(
    list,
    '#EXTM3U\n' +
      entries
        .map(
          ([group, name, kind], i) =>
            `#EXTINF:-1 group-title="${group}",${name}\nhttps://synthetic.invalid/${kind}/user/key/${i + 1}.ts`,
        )
        .join('\n'),
  );
  const c = new Catalog(resolve(data, 'catalog.db'));
  await c.import(list);
  c.close();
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
        LOCALCAST_ADMIN_PORT: '3140',
        LOCALCAST_VIEWER_PORT: '3141',
        LOCALCAST_STORAGE_DIR: directory,
      },
    },
  );
  await expect
    .poll(async () => {
      try {
        return (await fetch(base + '/api/health')).ok;
      } catch {
        return false;
      }
    })
    .toBe(true);
});
test.afterAll(async () => {
  if (child) {
    const b = await (await fetch(base + '/api/bootstrap')).json();
    await fetch(base + '/api/shutdown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': b.token },
      body: '{}',
    }).catch(() => {});
    await new Promise<void>((r) => {
      if (child.exitCode !== null) r();
      else {
        child.once('exit', () => r());
        setTimeout(() => {
          child.kill();
          r();
        }, 5000).unref();
      }
    });
  }
  if (directory) {
    expect(directory.startsWith(resolve('runtime') + sep)).toBe(true);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('a plain film title ignores year/quality decorations, shows large variants and preserves numerical titles', async ({
  page,
}) => {
  await page.goto(base);
  const chat = page.getByRole('region', { name: 'Asistente de Localcast' });
  const input = chat.getByLabel('Pregunta al asistente');
  await input.fill('La bola negra');
  await input.press('Enter');
  await expect(chat.getByText('2 coincidencias en tu catálogo.')).toBeVisible();
  await expect(page.locator('.library-pane .channel-card')).toHaveCount(2);
  await expect(page.locator('.library-pane .channel-card h3')).toHaveText([
    'La bola negra (2025) (4K)',
    'La bola negra (2025) HD',
  ]);
  await expect(chat.locator('.assistant-card')).toHaveCount(0);
  await input.fill('Busca La bola negra (2025) (4K)');
  await input.press('Enter');
  await expect(chat.getByText('2 coincidencias en tu catálogo.')).toHaveCount(1);
  await input.fill('1917');
  await input.press('Enter');
  await expect(page.locator('.library-pane .channel-card h3')).toHaveText(['1917 (2019)']);
  await input.fill('Información sobre el canal La 1');
  await input.press('Enter');
  await expect(chat.getByText(/No hay ninguna conexión web disponible/)).toBeVisible();
});

test('channel web summaries stay in the chat without links and keep large catalogue cards', async ({
  page,
}) => {
  await page.goto(base);
  const channel = await (await page.request.get(base + '/api/library?q=La%201')).json();
  await page.route('**/api/assistant/query', (route) =>
    route.fulfill({
      json: {
        text: 'Consulta web: **La 1** es un canal de RTVE. [Fuente](https://www.rtve.es/)',
        searchHtml: '<a href="https://www.rtve.es/">Google Search</a>',
        cards: [{ item: channel.items[0] }],
        sources: [
          {
            title: 'RTVE · Programación oficial',
            url: 'https://www.rtve.es/television/programacion/',
          },
        ],
      },
    }),
  );
  const chat = page.getByRole('region', { name: 'Asistente de Localcast' });
  await chat
    .getByLabel('Pregunta al asistente')
    .fill('Busca en Internet la programación de La 1 para mañana');
  await chat.getByLabel('Pregunta al asistente').press('Enter');
  await expect(chat.locator('.assistant-turn a, .assistant-turn iframe')).toHaveCount(0);
  await expect(chat.locator('.assistant-answer p')).toHaveText(
    'Consulta web: La 1 es un canal de RTVE. Fuente',
  );
  await expect(page.locator('.library-pane .channel-card h3')).toHaveText(['La 1 HD']);
  await expect(chat.locator('.assistant-card')).toHaveCount(0);
});
