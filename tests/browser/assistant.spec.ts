import { test, expect, chromium } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog } from '../../packages/catalog/src/index.js';

const base = 'http://127.0.0.1:3128';
let directory: string, child: ChildProcess;
test.beforeAll(async () => {
  directory = await mkdtemp(resolve('runtime', 'test-assistant-browser-'));
  const data = resolve(directory, 'runtime/test-3128/data');
  await mkdir(resolve(data, 'playlists'), { recursive: true });
  const list = resolve(data, 'playlists/library.m3u');
  await writeFile(
    list,
    '#EXTM3U\n#EXTINF:-1 group-title="Películas",Matrix (1999)\nhttps://synthetic.invalid/movie/user/key/1.mp4\n#EXTINF:-1 group-title="Series",Mi serie S1 E1\nhttps://synthetic.invalid/series/user/key/2.mp4\n',
  );
  const extra = [
    ['TV', 'Z Champions HD', 'live'],
    ['TV', 'A Liga de Campeones HD', 'live'],
    ['SERIES', 'Game of Thrones S1 E1', 'series'],
    ['SERIES', 'Game of Thrones S2 E1', 'series'],
    ['CINE TERROR', 'El bosque', 'movie'],
  ];
  const { appendFile } = await import('node:fs/promises');
  await appendFile(
    list,
    extra
      .map(
        ([group, name, kind], i) =>
          '#EXTINF:-1 group-title="' +
          group +
          '",' +
          name +
          '\nhttps://synthetic.invalid/' +
          kind +
          '/user/key/' +
          (100 + i) +
          '.ts\n',
      )
      .join(''),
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
        LOCALCAST_ADMIN_PORT: '3128',
        LOCALCAST_VIEWER_PORT: '3129',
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

test('assistant searches locally under broadcast, rejects unrelated questions and works at 320px', async ({
  page,
  request,
}) => {
  await page.goto(base);
  const assistant = page.getByRole('region', { name: 'Asistente de Localcast' });
  await expect(assistant).toBeVisible();
  const emission = page.getByRole('complementary', { name: 'Tu emisión' });
  expect(
    await assistant.evaluate(
      (el, previous) => !!el.previousElementSibling?.matches('aside.broadcast-pane'),
      null,
    ),
  ).toBe(true);
  await assistant.getByLabel('Pregunta al asistente').fill('Busca Matrix');
  await assistant.getByRole('button', { name: 'Enviar pregunta' }).click();
  await expect(assistant.getByText('1 coincidencia en tu catálogo.')).toBeVisible();
  await expect(assistant.getByRole('button', { name: 'Ver yo', exact: true })).toHaveCount(0);
  await expect(
    page.locator('.library-pane .channel-card').filter({ hasText: 'Matrix' }),
  ).toBeVisible();
  const boot = await (await request.get(base + '/api/bootstrap')).json();
  expect(boot.status.stream.phase).toBe('idle');
  expect(boot.status.local.phase).toBe('idle');
  await assistant.getByLabel('Pregunta al asistente').fill('Cuál es la capital de Francia');
  await assistant.getByLabel('Pregunta al asistente').press('Enter');
  await expect(
    assistant.getByText(
      'Solo puedo ayudarte con el catálogo, la programación y el uso de Localcast.',
    ),
  ).toBeVisible();
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await expect(assistant.getByRole('link', { name: /Obtener mi clave/ })).toHaveAttribute(
    'href',
    'https://aistudio.google.com/apikey',
  );
  await expect(assistant.getByLabel('2. Clave de Gemini')).toHaveAttribute('type', 'password');
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await assistant.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'artifacts/assistant-desktop.png' });
  await page.setViewportSize({ width: 320, height: 850 });
  await assistant.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(assistant.getByLabel('Pregunta al asistente')).toBeVisible();
  await page.screenshot({
    path: 'artifacts/assistant-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await assistant.getByRole('button', { name: 'Asistente', exact: true }).click();
  await expect(assistant.getByLabel('Pregunta al asistente')).toHaveCount(0);
  await expect(emission).toBeVisible();
  const unauthorised = await request.post(base + '/api/assistant/query', {
    data: { question: 'Busca Matrix' },
  });
  expect(unauthorised.status()).toBe(403);
});

test('Chrome adapter activation, restricted intent and cancellation use the same local resolver', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let active = 0;
    const session = () => ({
      async prompt(text: string) {
        if (text.includes('lento'))
          return new Promise((_r, reject) => setTimeout(() => reject(new Error('too slow')), 2000));
        return JSON.stringify({
          action: 'search',
          query: 'Matrix',
          category: 'movies',
          when: 'now',
        });
      },
      async clone() {
        return session();
      },
      destroy() {
        active--;
      },
    });
    Object.defineProperty(globalThis, 'LanguageModel', {
      configurable: true,
      value: {
        async availability() {
          return 'available';
        },
        async create() {
          active++;
          return session();
        },
      },
    });
  });
  await page.goto(base);
  const assistant = page.getByRole('region', { name: 'Asistente de Localcast' });
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await assistant.getByRole('button', { name: 'Activar IA de Chrome', exact: true }).click();
  await expect(assistant.getByText('IA de Chrome · local', { exact: true })).toBeVisible();
  await assistant.getByLabel('Pregunta al asistente').fill('Busca Matrix');
  await assistant.getByLabel('Pregunta al asistente').press('Enter');
  await expect(assistant.getByText('1 coincidencia en tu catálogo.')).toBeVisible();
  await assistant.getByLabel('Pregunta al asistente').fill('Busca lento');
  await assistant.getByLabel('Pregunta al asistente').press('Enter');
  await assistant.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(assistant.getByRole('button', { name: 'Enviar pregunta' })).toBeEnabled();
  await assistant.getByRole('button', { name: 'Usar búsqueda básica' }).click();
  await expect(assistant.getByText('Búsqueda básica · local', { exact: true })).toBeVisible();
});

test('real Chrome reports Spanish AI availability without downloading a model', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(base);
    const probe = await page.evaluate(async () => {
      const api = (globalThis as any).LanguageModel;
      try {
        return {
          exposed: !!api,
          availability: api
            ? await api.availability({
                expectedInputs: [{ type: 'text', languages: ['es'] }],
                expectedOutputs: [{ type: 'text', languages: ['es'] }],
              })
            : 'unavailable',
        };
      } catch {
        return { exposed: !!api, availability: 'unavailable' };
      }
    });
    expect(['available', 'downloadable', 'downloading', 'unavailable']).toContain(
      probe.availability,
    );
    await writeFile(
      resolve('artifacts/assistant-chrome-probe.json'),
      JSON.stringify({ browser: browser.version(), ...probe, inferenceTested: false }, null, 2),
    );
  } finally {
    await browser.close();
  }
});

test('Gemini setup presents errors, clears the key after connection and disconnects', async ({
  page,
}) => {
  await page.goto(base);
  const status = await (await page.request.get(base + '/api/assistant/status')).json();
  await page.route('**/api/assistant/gemini/connect', async (route) => {
    const input = route.request().postDataJSON();
    if (input.key === 'invalid-test-key')
      await route.fulfill({
        status: 400,
        json: { error: 'La clave no tiene acceso. Comprueba la clave.' },
      });
    else await route.fulfill({ json: { ...status, mode: 'gemini', connected: true } });
  });
  await page.route('**/api/assistant/gemini/disconnect', (route) =>
    route.fulfill({ json: { ...status, mode: 'basic', connected: false } }),
  );
  const assistant = page.getByRole('region', { name: 'Asistente de Localcast' });
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await assistant.getByLabel('2. Clave de Gemini').fill('invalid-test-key');
  await assistant.getByRole('button', { name: '3. Comprobar y guardar' }).click();
  await expect(assistant.getByRole('alert')).toContainText('La clave no tiene acceso');
  await assistant.getByLabel('2. Clave de Gemini').fill('synthetic-key-for-interface-test');
  await assistant.getByRole('button', { name: '3. Comprobar y guardar' }).click();
  await expect(assistant.getByText('Gemini · conexión externa', { exact: true })).toBeVisible();
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await expect(assistant.getByLabel('2. Clave de Gemini')).toHaveValue('');
  await assistant.getByRole('button', { name: 'Desconectar y borrar clave' }).click();
  await expect(assistant.getByText('Búsqueda básica · local', { exact: true })).toBeVisible();
});

test('main search ranks direct matches before related content and resolves natural Spanish without AI calls', async ({
  page,
}) => {
  const cloudQueries: string[] = [];
  page.on('request', (r) => {
    if (/assistant\/(query|resolve)/.test(r.url())) cloudQueries.push(r.url());
  });
  await page.goto(base);
  const search = page.getByRole('searchbox', { name: 'Buscar contenido' });
  const searchFor = async (text: string) => {
    const response = page.waitForResponse(
      (r) => r.url().includes('/api/library?') && new URL(r.url()).searchParams.get('q') === text,
    );
    await search.fill(text);
    await response;
  };
  await searchFor('champions');
  await expect(page.locator('.catalog-grid .channel-card h3').first()).toHaveText('Z Champions HD');
  await expect(
    page.getByRole('status').filter({ hasText: '1 coincidencias directas' }),
  ).toBeVisible();
  await expect(page.locator('.catalog-grid .channel-card')).toHaveCount(2);
  await searchFor('dónde puedo ver la champions');
  await expect(page.locator('.catalog-grid .channel-card')).toHaveCount(2);
  await searchFor('matrx');
  await expect(page.locator('.catalog-grid .channel-card h3')).toHaveText(['Matrix (1999)']);
  await searchFor('quiero ver pelis de miedo');
  await expect(page.locator('.catalog-grid .channel-card h3')).toHaveText(['El bosque']);
  await searchFor('juego de tronos');
  await expect(page.locator('.catalog-grid .channel-card')).toHaveCount(1);
  await expect(page.locator('.catalog-grid .channel-card h3')).toHaveText('Game of Thrones');
  expect(cloudQueries).toEqual([]);
});
