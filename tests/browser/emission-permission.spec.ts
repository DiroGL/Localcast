import { test, expect } from '@playwright/test';
import type { AppStatus } from '../../../packages/shared/src/index.js';
import { mockCatalogImages } from './images.js';

test('Emitir and Emitir prueba remain available before permission and can retry a denied request', async ({
  page,
}) => {
  await mockCatalogImages(page);
  // Model a normal idle session with no elevated helper, without displaying real UAC.
  const withoutHelper = (status: AppStatus) => ({
    ...status,
    firewall: {
      connected: false,
      enabled: false,
      verified: false,
      message: 'Puerto de emisión cerrado. El permiso se solicitará al pulsar Emitir.',
    },
  });
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch();
    const boot = await response.json();
    await route.fulfill({ response, json: { ...boot, status: withoutHelper(boot.status) } });
  });
  await page.route('**/api/events', async (route) => {
    const response = await page.request.get('/api/status');
    const status = withoutHelper(await response.json());
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify(status)}\n\n`,
    });
  });
  let attempts = 0;
  await page.route('**/api/start', async (route) => {
    attempts++;
    await route.fulfill({
      status: 400,
      json: { error: 'No se ha autorizado el acceso de emisión. Pulsa Emitir para reintentar.' },
    });
  });
  let demos = 0;
  await page.route('**/api/demo', async (route) => {
    demos++;
    await route.fulfill({ status: 202, json: { ok: true } });
  });
  await page.goto('/');
  await expect(page.getByText('Acceso de emisión cerrado', { exact: true })).toBeVisible();
  expect(attempts).toBe(0);
  const emit = page.getByRole('button', { name: /^Emitir / }).first();
  await expect(emit).toBeEnabled();
  await emit.click();
  await expect(page.getByRole('status')).toContainText('No se ha autorizado');
  await emit.click();
  await expect.poll(() => attempts).toBe(2);
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const demo = page.getByRole('button', { name: 'Emitir prueba', exact: true });
  await expect(demo).toBeEnabled();
  await demo.click();
  await expect.poll(() => demos).toBe(1);
});
