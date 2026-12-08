import { test, expect } from '@playwright/test';
import { mockCatalogImages } from './images.js';

test('idle catalog only loads nearby thumbnails and starts no playback or external non-image traffic', async ({
  page,
  request,
}) => {
  const external: { url: string; type: string }[] = [];
  const actions: string[] = [];
  page.on('request', (req) => {
    if (!req.url().startsWith('http://127.0.0.1:'))
      external.push({ url: req.url(), type: req.resourceType() });
    if (req.method() === 'POST') actions.push(req.url());
  });
  await mockCatalogImages(page);
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name: /^Películas/ })
    .click();
  await expect(page.locator('.channel-card').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator('.catalog-image img').first()).toBeVisible();
  await expect(page.locator('.topbar .network-badge')).toHaveText('Sin reproducción');
  const result = await (await request.get('/api/library?category=movies')).json();
  const totalLogos = result.items.filter((item: { logo?: string }) => item.logo).length;
  expect(external.length).toBeLessThan(totalLogos);
  expect(external.filter((req) => req.type !== 'image')).toEqual([]);
  const tmdb = external.filter((req) => new URL(req.url).hostname === 'image.tmdb.org');
  expect(tmdb.length).toBeGreaterThan(0);
  expect(
    tmdb.every(
      (req) => new URL(req.url).pathname.startsWith('/t/p/w500/') || req.url.endsWith('.svg'),
    ),
  ).toBe(true);
  const settled = external.length;
  await page.waitForTimeout(1500);
  expect(external.length).toBe(settled);
  expect(actions).toEqual([]);
  const status = await (await request.get('/api/status')).json();
  expect(status.stream.phase).toBe('idle');
  expect(status.local.phase).toBe('idle');
  expect(status.firewall.enabled).toBe(false);
});

test('a section seen before is shown at once, without waiting for the server again', async ({
  page,
}) => {
  await mockCatalogImages(page);
  const heading = page.locator('.results-heading h2');
  const cards = page.locator('.catalog-grid .channel-card').first();
  const seasons = page.locator('.season-card').first();
  const section = (name: RegExp) =>
    page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name });
  async function visit(timeout: number) {
    await section(/^Películas/).click();
    await expect(heading).toHaveText('Películas disponibles');
    await expect(cards).toBeVisible({ timeout });
    await section(/^Series/).click();
    await expect(heading).toHaveText('Series disponibles');
    await expect(page.locator('.collection-open').first()).toBeVisible({ timeout });
    await page.locator('.collection-open').first().click();
    await expect(seasons).toBeVisible({ timeout });
    await seasons.click();
    await expect(heading).toHaveText('Episodios');
    await expect(cards).toBeVisible({ timeout });
    await section(/^TV/).click();
    await expect(heading).toHaveText('Canales disponibles');
    await expect(cards).toBeVisible({ timeout });
  }
  await page.goto('/');
  await expect(cards).toBeVisible({ timeout: 60000 });
  await visit(60000);
  // From here on the server answers late: only what the panel kept can be on screen in time.
  await page.route(/\/api\/(library|catalog|series)\b/, async (route) => {
    await new Promise((done) => setTimeout(done, 4000));
    await route.continue().catch(() => {});
  });
  await visit(1500);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
