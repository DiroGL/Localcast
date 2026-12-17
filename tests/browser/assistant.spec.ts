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

test('assistant searches locally under broadcast, explains how to enable general answers and works at 320px', async ({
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
  await expect(assistant.getByText(/Para preguntas generales/)).toBeVisible();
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

test('Chrome adapter activation, general answers and cancellation use the same local resolver', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let active = 0;
    const session = () => ({
      async prompt(text: string) {
        if (text.includes('Francia'))
          return JSON.stringify({
            action: 'outside',
            answer: 'París.',
            query: '',
            category: '',
            when: 'now',
          });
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
  await assistant.getByLabel('Pregunta al asistente').fill('Capital de Francia');
  await assistant.getByLabel('Pregunta al asistente').press('Enter');
  await expect(assistant.getByText('París.')).toBeVisible();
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
    else
      await route.fulfill({
        json: {
          ...status,
          mode: 'gemini',
          connected: true,
          connections: status.connections?.map((c: any) =>
            c.provider === 'gemini' ? { ...c, connected: true } : c,
          ),
        },
      });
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
    page.getByRole('status').filter({ hasText: '2 resultados · 1 directos · 1 relacionados' }),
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

test('TV guide opens all channels and filters by exact channel from its icon', async ({ page }) => {
  const boot = await (await fetch(base + '/api/bootstrap')).json();
  const library = await (await fetch(base + '/api/library?category=tv&sort=source')).json();
  const channels = library.items
    .filter((x: any) => x.category === 'tv')
    .map((x: any, order: number) => ({ id: x.id, name: x.name, programmes: 1, order }));
  expect(channels.length).toBe(2);
  const actualSnapshot = await (await fetch(base + '/api/assistant/guide/snapshot')).json();
  expect(actualSnapshot.channels.map((c: any) => c.id)).toEqual(channels.map((c: any) => c.id));
  let snapshots = 0;
  await page.route('**/api/assistant/guide/snapshot', async (route) => {
    snapshots++;
    const selected = new URL(route.request().url()).searchParams.get('channel');
    await route.fulfill({
      json: {
        channels: [...channels].reverse(),
        programmes: channels
          .filter((c: any) => !selected || c.id === selected)
          .map((c: any, i: number) => ({
            channel: c.id,
            title: 'Programa ' + c.name,
            description: 'Descripción de prueba',
            start: 1800000000 + i * 3600,
            end: 1800003600 + i * 3600,
            zone: 'Europe/Madrid',
            updated: Date.now(),
          })),
        total: selected ? 1 : 2,
        page: 1,
        pages: 1,
      },
    });
  });
  await page.route('**/api/assistant/guide', async (route) => {
    await route.fulfill({ json: { channels, programmes: [], total: 2, page: 1, pages: 1 } });
  });
  await page.goto(base);
  await page.getByRole('button', { name: /^TV\s/ }).click();
  const card = page.locator('.channel-card').filter({ hasText: channels[0].name });
  const calendarStyle = await card.locator('.channel-guide-button').evaluate((el) => {
    const s = getComputedStyle(el);
    return { width: s.width, height: s.height, radius: s.borderRadius, color: s.color };
  });
  const starStyle = await card
    .locator('.favorite-button:not(.channel-guide-button)')
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return { width: s.width, height: s.height, radius: s.borderRadius };
    });
  expect({
    width: calendarStyle.width,
    height: calendarStyle.height,
    radius: calendarStyle.radius,
  }).toEqual(starStyle);
  expect(calendarStyle.color).toBe('rgb(143, 208, 255)');
  let refreshes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/assistant/guide/refresh')) refreshes++;
  });
  await page.getByRole('button', { name: 'Ver guía', exact: true }).click();
  const guide = page.getByRole('dialog');
  await expect(guide.getByText('Cargando programación…')).toHaveCount(0);
  await expect(guide.locator('article')).toHaveCount(2);
  await expect(guide.locator('.epg-channel strong')).toHaveText(channels.map((c: any) => c.name));
  await guide.locator('.epg-programme button').first().hover();
  await expect(guide.getByRole('region', { name: 'Información del programa' })).toContainText(
    'Descripción de prueba',
  );
  await guide.getByLabel('Buscar en la guía').fill(channels[0].name);
  await expect(guide.locator('.epg-row')).toHaveCount(1);
  await guide.getByLabel('Buscar en la guía').fill('no existe este programa');
  await expect(guide.getByText('No hay canales ni programas que coincidan.')).toBeVisible();
  await guide.getByLabel('Buscar en la guía').fill('');
  await guide.getByRole('button', { name: 'Seis horas después' }).click();
  await expect(guide.locator('article')).toHaveCount(0);
  await guide.getByRole('button', { name: 'Seis horas antes' }).click();
  await expect(guide.locator('article')).toHaveCount(2);
  await page.screenshot({ path: 'artifacts/tv-guide-timeline.png' });
  await guide.getByRole('button', { name: 'Cerrar guía' }).click();
  await page.getByRole('button', { name: 'Ver guía de ' + channels[0].name, exact: true }).click();
  await expect(guide.getByText('Cargando programación…')).toHaveCount(0);
  await expect(guide.locator('article')).toHaveCount(1);
  await expect(guide.getByLabel('Canal de la guía')).toHaveValue(channels[0].id);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await guide.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(guide).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver guía', exact: true }).click();
  await expect(guide.getByText('Cargando programación…')).toHaveCount(0);
  await expect(guide.locator('.epg-channel strong')).toHaveText(channels.map((c: any) => c.name));
  await guide.getByRole('button', { name: 'Cerrar guía' }).click();
  const status = await (await fetch(base + '/api/status')).json();
  expect(status.stream.phase).toBe(boot.status.stream.phase);
  expect(refreshes).toBe(0);
  expect(snapshots).toBe(1);
});

test('compact chat focuses the reply and full history retains more than six questions in an accessible modal', async ({
  page,
}) => {
  await page.route('**/api/assistant/query', (route) =>
    route.fulfill({ json: { text: 'Respuesta de prueba. '.repeat(50), cards: [] } }),
  );
  await page.goto(base);
  const assistant = page.getByRole('region', { name: 'Asistente de Localcast' });
  for (let i = 1; i <= 8; i++) {
    await assistant.getByLabel('Pregunta al asistente').fill('Consulta número ' + i);
    await assistant.getByRole('button', { name: 'Enviar pregunta' }).click();
    await expect(assistant.getByLabel('Pregunta al asistente')).toHaveValue('');
    await expect(assistant.locator('.assistant-turn')).toHaveCount(1);
  }
  const answerPosition = await assistant.locator('.assistant-history').evaluate((el) => {
    const log = el.getBoundingClientRect();
    const answer = el.querySelector('.assistant-answer')!.getBoundingClientRect();
    return { top: answer.top - log.top, bottom: answer.bottom - log.bottom };
  });
  expect(answerPosition.top).toBeGreaterThanOrEqual(0);
  expect(answerPosition.top).toBeLessThan(30);
  expect(answerPosition.bottom).toBeGreaterThan(0);
  await assistant.getByRole('button', { name: 'Abrir historial completo' }).click();
  const dialog = page.getByRole('dialog', { name: 'Todos los mensajes' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.assistant-turn')).toHaveCount(8);
  await expect(dialog.getByText('Consulta número 1', { exact: true })).toHaveCount(1);
  await expect(dialog.getByText('Consulta número 8', { exact: true })).toHaveCount(1);
  await page.screenshot({ path: 'artifacts/assistant-history-desktop.png' });
  await page.setViewportSize({ width: 320, height: 850 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(dialog.getByRole('button', { name: 'Cerrar historial' })).toBeVisible();
  await page.screenshot({ path: 'artifacts/assistant-history-mobile.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(assistant.getByRole('button', { name: 'Abrir historial completo' })).toBeFocused();
  await assistant.getByRole('button', { name: 'Abrir historial completo' }).click();
  await expect(dialog.locator('.assistant-turn')).toHaveCount(8);
  await dialog.getByRole('button', { name: 'Cerrar historial' }).click();
  await expect(assistant.getByLabel('Pregunta al asistente')).toBeEnabled();
});

test('provider selector saves separate connections, labels paid APIs and keeps broadcast controls compact', async ({
  page,
}) => {
  const original = await (await fetch(base + '/api/assistant/status')).json();
  const providers = ['gemini', 'groq', 'openrouter', 'openai', 'claude', 'opencode'];
  let state = {
    ...original,
    mode: 'basic',
    connected: false,
    webProvider: 'none',
    connections: providers.map((provider) => ({
      provider,
      connected: false,
      model:
        provider === 'gemini'
          ? 'gemini-3.5-flash-lite'
          : provider === 'groq'
            ? 'openai/gpt-oss-20b'
            : provider === 'openrouter'
              ? 'openrouter/free'
              : provider === 'openai'
                ? 'gpt-5-nano'
                : provider === 'claude'
                  ? 'claude-haiku-4-5'
                  : '',
    })),
  };
  const submitted: any[] = [];
  await page.route('**/api/assistant/status', (route) => route.fulfill({ json: state }));
  await page.route('**/api/assistant/providers/connect', async (route) => {
    const body = route.request().postDataJSON();
    submitted.push(body);
    state = {
      ...state,
      mode: body.provider,
      model: body.model,
      connected: true,
      connections: state.connections.map((c) =>
        c.provider === body.provider ? { ...c, connected: true, model: body.model } : c,
      ),
    };
    await route.fulfill({ json: state });
  });
  await page.route('**/api/assistant/settings', async (route) => {
    const body = route.request().postDataJSON();
    state = {
      ...state,
      mode: body.mode,
      model: state.connections.find((c) => c.provider === body.mode)?.model || state.model,
    };
    await route.fulfill({ json: state });
  });
  await page.goto(base);
  const assistant = page.getByRole('region', { name: 'Asistente de Localcast' });
  const broadcast = page.getByRole('complementary', { name: 'Tu emisión' });
  expect((await broadcast.boundingBox())!.height).toBeLessThan(360);
  await expect(broadcast.getByText('Sin emisión activa', { exact: true })).toBeVisible();
  const advanced = broadcast.locator('.broadcast-advanced');
  expect(await advanced.getAttribute('open')).toBeNull();
  await advanced.locator('summary').click();
  await expect(broadcast.getByText('Espectadores conectados', { exact: true })).toBeVisible();
  await advanced.locator('summary').click();
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await assistant.getByLabel('Configurar proveedor').selectOption('groq');
  await assistant.getByLabel('2. Clave de Groq').fill('synthetic-groq-key-long-enough');
  await assistant.getByRole('button', { name: 'Comprobar y guardar conexión' }).click();
  await expect(assistant.getByLabel('Proveedor del chat')).toHaveValue('groq');
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await assistant.getByLabel('Configurar proveedor').selectOption('openrouter');
  await expect(assistant.getByLabel('Modelo', { exact: true })).toHaveValue('openrouter/free');
  await assistant.getByLabel('2. Clave de OpenRouter').fill('synthetic-openrouter-key-long-enough');
  await assistant.getByRole('button', { name: 'Comprobar y guardar conexión' }).click();
  await expect(assistant.getByLabel('Proveedor del chat')).toHaveValue('openrouter');
  await assistant.getByLabel('Proveedor del chat').selectOption('groq');
  await expect(assistant.getByLabel('Proveedor del chat')).toHaveValue('groq');
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await expect(assistant.getByLabel('2. Clave de OpenRouter')).toHaveValue('');
  await assistant.getByLabel('Configurar proveedor').selectOption('openai');
  await assistant.getByLabel('2. Clave de OpenAI / GPT').fill('synthetic-gpt-key-long-enough');
  await expect(
    assistant.getByRole('button', { name: 'Comprobar y guardar conexión' }),
  ).toBeDisabled();
  await assistant.getByLabel('Acepto usar la API de pago de este proveedor').check();
  await expect(
    assistant.getByRole('button', { name: 'Comprobar y guardar conexión' }),
  ).toBeEnabled();
  expect(submitted.map((c) => c.provider)).toEqual(['groq', 'openrouter']);
  await assistant.getByRole('button', { name: 'Configurar asistente' }).click();
  await page.screenshot({ path: 'artifacts/providers-broadcast-compact.png' });
  await page.setViewportSize({ width: 320, height: 850 });
  await assistant.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(assistant.getByLabel('Proveedor del chat')).toBeVisible();
});

test('movie cards display provider ratings automatically without an assistant question or IMDb request', async ({
  page,
}) => {
  const queries: string[] = [];
  let batches = 0;
  page.on('request', (r) => {
    if (/assistant\/(query|resolve)/.test(r.url())) queries.push(r.url());
  });
  await page.route('**/api/assistant/ratings', async (route) => {
    batches++;
    const { ids } = route.request().postDataJSON();
    await route.fulfill({
      json: { ratings: Object.fromEntries(ids.map((id: string) => [id, '4.35/5 · Proveedor'])) },
    });
  });
  await page.goto(base);
  const search = page.getByRole('searchbox', { name: 'Buscar contenido' });
  await search.fill('Matrix');
  const card = page.locator('.library-pane .channel-card').filter({ hasText: 'Matrix (1999)' });
  await expect(card.locator('.provider-rating')).toHaveText('★ 4.35/5 · Proveedor');
  expect(batches).toBeGreaterThan(0);
  expect(queries).toEqual([]);
  await search.fill('');
  await page.getByRole('button', { name: /^Series\s/ }).click();
  await expect(page.locator('.collection-card .provider-rating').first()).toContainText(
    'Proveedor',
  );
});
