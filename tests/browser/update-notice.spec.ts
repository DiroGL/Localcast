import { test, expect, type Page } from '@playwright/test';

// The server and GitHub are simulated: only what the panel does with each state is under test.
const base = {
  current: '1.1.0',
  latest: '1.2.0',
  notes: '',
  progress: 0,
  error: '',
  checked: true,
};

async function simulate(page: Page, first: Record<string, unknown>) {
  const sent: string[] = [];
  let state: Record<string, unknown> = { ...base, ...first };
  await page.route('**/api/update', (route) => route.fulfill({ json: state }));
  await page.route('**/api/update/download', (route) => {
    sent.push('download');
    state = { ...base, phase: 'downloading', progress: 40 };
    return route.fulfill({ json: state, status: 202 });
  });
  await page.route('**/api/update/install', (route) => {
    sent.push('install');
    state = { ...base, phase: 'installing' };
    return route.fulfill({ json: state });
  });
  await page.goto('/');
  return {
    sent,
    set: (next: Record<string, unknown>) => (state = { ...base, ...next }),
  };
}
const notice = (page: Page) => page.locator('.update-notice');

test('nothing is shown when Localcast is up to date, or when it is not an installed build', async ({
  page,
}) => {
  await simulate(page, { phase: 'current', latest: null });
  await page.waitForTimeout(2500);
  await expect(notice(page)).toHaveCount(0);
});

test('a newer release is announced and nothing is downloaded until it is asked for', async ({
  page,
}) => {
  const sim = await simulate(page, { phase: 'available' });
  await expect(notice(page)).toContainText('Hay una versión nueva de Localcast');
  await expect(notice(page)).toContainText('1.2.0');
  await expect(notice(page)).toContainText('Tienes la 1.1.0');
  expect(sim.sent).toEqual([]);

  await notice(page).getByRole('button', { name: 'Descargar' }).click();
  await expect.poll(() => sim.sent).toEqual(['download']);
  await expect(notice(page)).toContainText('Descargando la versión 1.2.0');
  await expect(notice(page).locator('progress')).toHaveAttribute('value', '40');

  sim.set({ phase: 'ready', progress: 100 });
  await expect(notice(page)).toContainText('La versión 1.2.0 está lista');
  await expect(notice(page)).toContainText('No debe haber ninguna emisión');
  expect(sim.sent).toEqual(['download']);

  await notice(page).getByRole('button', { name: 'Instalar y reiniciar' }).click();
  await expect.poll(() => sim.sent).toEqual(['download', 'install']);
  await expect(notice(page)).toContainText('Instalando la actualización');
});

test('"Más tarde" hides the notice for the visit, and a failed download can be retried', async ({
  page,
}) => {
  await simulate(page, { phase: 'available' });
  await notice(page).getByRole('button', { name: 'Más tarde' }).click();
  await expect(notice(page)).toHaveCount(0);

  await page.unroute('**/api/update');
  await page.route('**/api/update', (route) =>
    route.fulfill({
      json: {
        ...base,
        phase: 'error',
        error: 'El instalador descargado no coincide con el SHA-256 publicado. Se ha descartado.',
      },
    }),
  );
  await page.reload();
  await expect(notice(page)).toContainText('No se pudo actualizar');
  await expect(notice(page)).toContainText('SHA-256');
  await expect(notice(page).getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await notice(page).getByRole('button', { name: 'Cerrar' }).click();
  await expect(notice(page)).toHaveCount(0);
});

test('an installation the server refuses is explained and the notice stays', async ({ page }) => {
  await simulate(page, { phase: 'ready', progress: 100 });
  await page.unroute('**/api/update/install');
  await page.route('**/api/update/install', (route) =>
    route.fulfill({
      status: 400,
      json: { error: 'Detén la emisión y la reproducción antes de actualizar.' },
    }),
  );
  await notice(page).getByRole('button', { name: 'Instalar y reiniciar' }).click();
  await expect(notice(page)).toContainText('Detén la emisión');
  await expect(notice(page).getByRole('button', { name: 'Instalar y reiniciar' })).toBeVisible();
});
