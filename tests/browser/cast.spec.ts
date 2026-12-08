import { test, expect } from '@playwright/test';
import type { AppStatus, CastState } from '../../packages/shared/src/index.js';
import { mockCatalogImages } from './images.js';

test('the broadcast pane finds a Chromecast, sends the emission, shows its state and stops', async ({
  page,
}) => {
  await mockCatalogImages(page);
  let live = false;
  let cast: CastState = {
    phase: 'idle',
    device: null,
    quality: 720,
    message: 'Sin envío al Chromecast.',
  };
  // A live broadcast and a television are simulated; no media or Cast traffic leaves the test.
  const withCast = (status: AppStatus): AppStatus => ({
    ...status,
    casts: cast.device ? [cast] : [],
    stream: live
      ? { ...status.stream, phase: 'live', generation: 'g', variants: [] }
      : status.stream,
  });
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch();
    const boot = await response.json();
    await route.fulfill({ response, json: { ...boot, status: withCast(boot.status) } });
  });
  // Read once: asking again from inside the mock fails when a reload discards the request.
  const base: AppStatus = await (await page.request.get('/api/status')).json();
  await page.route('**/api/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `retry: 200\ndata: ${JSON.stringify(withCast(base))}\n\n`,
    }),
  );
  await page.route('**/api/cast/discover', (route) =>
    route.fulfill({
      json: { devices: [{ name: 'Salón', address: '192.0.2.10', model: 'Chromecast' }] },
    }),
  );
  const sent: { body: unknown; token: string | undefined }[] = [];
  await page.route('**/api/cast/start', async (route) => {
    sent.push({
      body: route.request().postDataJSON(),
      token: route.request().headers()['x-localcast-token'],
    });
    cast = {
      phase: 'playing',
      device: { name: 'Salón', address: '192.0.2.10' },
      quality: 720,
      message: 'Reproduciendo en el televisor.',
    };
    await route.fulfill({ status: 202, json: { ok: true } });
  });
  const stops: unknown[] = [];
  await page.route('**/api/cast/stop', async (route) => {
    stops.push(route.request().postDataJSON());
    cast = { ...cast, phase: 'idle', message: 'Sin envío al Chromecast.' };
    await route.fulfill({ json: { ok: true } });
  });

  await page.goto('/');
  const panel = page.getByRole('group', { name: 'Chromecast' });
  const send = panel.getByRole('button', { name: 'Enviar al televisor' });
  // Folded while unused, so the broadcast pane stays compact.
  await expect(panel).toBeVisible();
  await expect(send).toBeHidden();
  await panel.getByText('Chromecast / Fire TV', { exact: true }).click();
  await panel.getByRole('button', { name: 'Buscar aparatos' }).click();
  await expect(panel.getByLabel('Dirección IP del televisor')).toHaveValue('192.0.2.10');
  await expect(send).toBeDisabled();
  await expect(panel.getByText('Inicia una emisión para poder enviarla.')).toBeVisible();

  live = true;
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].body).toEqual({ address: '192.0.2.10', name: 'Salón', quality: 720 });
  expect(sent[0].token).toMatch(/^[a-f0-9]{64}$/);
  await expect(panel.getByText('Reproduciendo en el televisor.')).toBeVisible();
  await expect(panel.getByText('Salón', { exact: true })).toBeVisible();
  await panel.screenshot({ path: 'artifacts/cast-playing.png' });

  await panel.getByRole('button', { name: 'Detener envío' }).click();
  await expect.poll(() => stops).toEqual([{ address: '192.0.2.10' }]);

  // The last receiver is remembered, and an address can be typed when discovery finds nothing.
  await page.reload();
  await panel.getByText('Chromecast / Fire TV', { exact: true }).click();
  const address = panel.getByLabel('Dirección IP del televisor');
  await expect(address).toHaveValue('192.0.2.10');
  await address.fill('192.0.2.44');
  await panel.getByLabel('Calidad en el televisor').selectOption('480');
  await send.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].body).toEqual({ address: '192.0.2.44', name: 'Chromecast', quality: 480 });

  await page.screenshot({ path: 'artifacts/cast-panel.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the real server protects the cast routes and refuses to send without an emission', async ({
  request,
}) => {
  expect((await request.post('/api/cast/start', { data: {} })).status()).toBe(403);
  const boot = await (await request.get('/api/bootstrap')).json();
  expect(boot.status.casts).toEqual([]);
  const response = await request.post('/api/cast/start', {
    headers: { 'X-Localcast-Token': boot.token },
    data: { address: '127.0.0.9' },
  });
  expect(response.status()).toBe(400);
  expect((await response.json()).error).toMatch(/^E802 · /);
});
