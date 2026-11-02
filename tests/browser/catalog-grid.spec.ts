import { test, expect } from '@playwright/test';
import { mockCatalogImages } from './images.js';

test('folder symbols, stable card dimensions and complete rows work across catalog pages', async ({
  page,
  request,
}) => {
  await mockCatalogImages(page);
  await page.goto('/');
  const grid = page.locator('.catalog-grid');
  const cards = grid.locator('.channel-card');
  await expect(cards.first()).toBeVisible({ timeout: 60000 });
  const reference = await cards.first().boundingBox();
  expect(reference!.height).toBe(412);
  const columns = await grid.evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length,
  );
  expect((await cards.count()) % columns).toBe(0);

  const country = page.locator('.group-button').filter({ hasText: /^España/ });
  await expect
    .poll(() =>
      country
        .locator('.folder-symbol.country img')
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  const motor = page.locator('.group-button').filter({ hasText: /F1 Formula 1/ });
  await expect(motor.locator('.folder-symbol.sport svg')).toHaveCount(1);

  // Exercise the actual API, including the final short page and episode endpoint.
  for (const endpoint of ['library', 'catalog']) {
    const first = await (await request.get(`/api/${endpoint}?category=tv&limit=5`)).json();
    expect(first.items).toHaveLength(5);
    expect(first.pages).toBe(Math.ceil(first.total / 5));
    const next = await (await request.get(`/api/${endpoint}?category=tv&limit=5&page=2`)).json();
    expect(next.items).toHaveLength(5);
    expect(
      next.items.some((item: { id: string }) =>
        first.items.some((other: { id: string }) => item.id === other.id),
      ),
    ).toBe(false);
    const last = await (
      await request.get(`/api/${endpoint}?category=tv&limit=5&page=${first.pages}`)
    ).json();
    expect(last.items).toHaveLength(first.total - (first.pages - 1) * 5);
  }

  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await expect(page.locator('.pagination')).toContainText('Página 2');
  expect((await cards.count()) % columns).toBe(0);
  expect((await cards.first().boundingBox())!.width).toBe(reference!.width);

  // A single result must keep the same width and height as a populated TV page.
  const data = await (await request.get('/api/library?category=tv')).json();
  await page.route('**/api/library?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('q') === 'tarjeta unica de prueba') {
      await route.fulfill({
        json: { items: [data.items[0]], total: 1, page: 1, pages: 1, globalSearch: true },
      });
    } else await route.continue();
  });
  await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill('tarjeta unica de prueba');
  await expect(cards).toHaveCount(1);
  const single = await cards.first().boundingBox();
  expect(single!.width).toBe(reference!.width);
  expect(single!.height).toBe(reference!.height);
  await page.screenshot({ path: 'artifacts/catalogo-tarjeta-unica.png', fullPage: false });

  await page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name: /^Series/ })
    .click();
  await expect(grid.locator('.collection-card').first()).toBeVisible();
  const collection = await grid.locator('.collection-card').first().boundingBox();
  expect(collection!.width).toBe(reference!.width);
  expect(collection!.height).toBe(reference!.height);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect
    .poll(async () => {
      const count = await cards.count();
      const tracks = await grid.evaluate(
        (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length,
      );
      return count > 0 && count % tracks === 0;
    })
    .toBe(true);
});
