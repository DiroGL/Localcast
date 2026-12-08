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
