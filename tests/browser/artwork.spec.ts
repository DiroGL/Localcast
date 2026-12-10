import { test, expect, type Page } from '@playwright/test';
import { mockCatalogImages } from './images.js';

// Library and Internet lookup are simulated: only what the panel does with them is under test.
const card = (id: string, name: string, category: string, extra: object = {}) => ({
  itemType: 'channel',
  id,
  name,
  group: category === 'tv' ? 'Canales' : 'Cine',
  category,
  kind: category === 'tv' ? 'live' : 'vod',
  logo: null,
  year: 2020,
  favorite: false,
  ...extra,
});
const POSTER = 'https://m.media-amazon.com/images/M/found.jpg';
const LOGO = 'https://logos.example/la1.png';

async function simulate(page: Page, items: object[], answer: Record<string, string>, delay = 0) {
  const asked: string[][] = [];
  await mockCatalogImages(page);
  await page.route('**/api/library?*', (route) =>
    route.fulfill({
      json: { items, total: items.length, page: 1, pages: 1, globalSearch: false },
    }),
  );
  await page.route('**/api/assistant/ratings', (route) => route.fulfill({ json: { ratings: {} } }));
  await page.route('**/api/assistant/artwork', async (route) => {
    const { ids } = route.request().postDataJSON() as { ids: string[] };
    asked.push(ids);
    if (delay) await new Promise((done) => setTimeout(done, delay));
    await route.fulfill({
      json: {
        posters: Object.fromEntries(ids.filter((id) => answer[id]).map((id) => [id, answer[id]])),
      },
    });
  });
  await page.goto('/');
  return asked;
}
const section = (page: Page, name: RegExp) =>
  page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name })
    .click();

test('a film that came without picture shows the one found on the Internet, once the card is drawn', async ({
  page,
}) => {
  const asked = await simulate(
    page,
    [
      card('sin-imagen', '#JeSuisLà (2020)', 'movies'),
      card('ya-tiene', 'Con imagen', 'movies', { logo: 'https://img.invalid/a.jpg' }),
    ],
    { 'sin-imagen': POSTER },
  );
  await section(page, /^Películas/);
  const without = page.locator('.channel-card', { hasText: '#JeSuisLà' });
  // The card is there at once, with its placeholder: the page is not held back by the lookup.
  await expect(without).toBeVisible();
  await expect(without.locator('.catalog-image img')).toHaveAttribute('src', POSTER, {
    timeout: 5000,
  });
  // What already has a picture is never asked for.
  expect(asked.flat()).toEqual(['sin-imagen']);
  await expect(
    page.locator('.channel-card', { hasText: 'Con imagen' }).locator('img'),
  ).toHaveAttribute('src', 'https://img.invalid/a.jpg');
});

test('channels without logo get theirs, and one nobody knows shows its initials without being asked again', async ({
  page,
}) => {
  const asked = await simulate(
    page,
    [card('la1', 'ES: LA 1 HD', 'tv'), card('rara', 'Canal desconocido', 'tv')],
    { la1: LOGO },
  );
  await section(page, /^TV/);
  const la1 = page.locator('.channel-card', { hasText: 'LA 1' });
  await expect(la1.locator('.catalog-image img')).toHaveAttribute('src', LOGO, { timeout: 5000 });
  const rare = page.locator('.channel-card', { hasText: 'Canal desconocido' });
  await expect(rare.locator('.catalog-image img')).toHaveCount(0);
  await expect(rare.locator('.catalog-image .monogram-text')).toHaveText('CD');
  await expect(rare.locator('.catalog-image svg')).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(asked).toHaveLength(1);
});

test('a page asks only for the pictures near the screen, at the size of a card', async ({
  page,
}) => {
  const items = Array.from({ length: 60 }, (_, index) =>
    card('cine-' + index, 'Película ' + index, 'movies', {
      logo: `https://image.tmdb.org/t/p/original/p${index}.jpg`,
    }),
  );
  const requested: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'image' && request.url().includes('image.tmdb.org'))
      requested.push(new URL(request.url()).pathname);
  });
  await simulate(page, items, {});
  await section(page, /^Películas/);
  await expect(page.locator('.catalog-image img.ready').first()).toBeVisible();
  await page.waitForTimeout(800);
  expect(requested.every((path) => path.startsWith('/t/p/w342/'))).toBe(true);
  expect(requested.length).toBeGreaterThan(0);
  expect(requested.length).toBeLessThan(items.length);
  // Scrolling to the end brings the rest, and none is asked for twice.
  const near = requested.length;
  await page.locator('.catalog-grid .channel-card').last().scrollIntoViewIfNeeded();
  await expect.poll(() => requested.length).toBeGreaterThan(near);
  expect(new Set(requested).size).toBe(requested.length);
});

test('a card never draws its icon under a picture that is still loading', async ({ page }) => {
  await simulate(page, [card('lenta', 'Imagen lenta', 'movies', { logo: LOGO })], {});
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(LOGO, async (route) => {
    await held;
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"/>',
    });
  });
  await section(page, /^Películas/);
  const slow = page.locator('.channel-card', { hasText: 'Imagen lenta' });
  await expect(slow.locator('.catalog-image img')).toHaveAttribute('src', LOGO);
  await expect(slow.locator('.catalog-image svg')).toHaveCount(0);
  await expect(slow.locator('.catalog-image img')).toHaveCSS('opacity', '0');
  release();
  await expect(slow.locator('.catalog-image img')).toHaveCSS('opacity', '1');
});

test('what the page already knows has no picture is drawn at once and not asked for', async ({
  page,
}) => {
  const asked = await simulate(
    page,
    [card('rara', 'Canal desconocido', 'tv', { noPicture: true })],
    {},
  );
  await section(page, /^TV/);
  await expect(page.locator('.monogram-text')).toHaveText('CD', { timeout: 1000 });
  await page.waitForTimeout(800);
  expect(asked).toEqual([]);
});

test('a series card keeps the picture it showed when the provider offers another', async ({
  page,
}) => {
  const series = {
    itemType: 'series',
    id: 'una-serie',
    name: 'Una serie',
    group: 'Series',
    category: 'series',
    logo: LOGO,
    year: 2020,
    favorite: false,
    episodeCount: 1,
    seasonCount: 1,
  };
  await simulate(page, [series], {});
  await page.unroute('**/api/assistant/ratings');
  await page.route('**/api/assistant/ratings', (route) =>
    route.fulfill({ json: { ratings: { 'una-serie': '8' }, posters: { 'una-serie': POSTER } } }),
  );
  await section(page, /^Series/);
  const shown = page.locator('.collection-card', { hasText: 'Una serie' });
  await expect(shown).toContainText('★ 8');
  await expect(shown.locator('.catalog-image img')).toHaveAttribute('src', LOGO);
});

test('while a logo is still being looked for the card stays empty, so it changes once, not twice', async ({
  page,
}) => {
  await simulate(
    page,
    [card('la1', 'ES: LA 1 HD', 'tv'), card('rara', 'Canal desconocido', 'tv')],
    {
      la1: LOGO,
    },
    2500,
  );
  await section(page, /^TV/);
  const la1 = page.locator('.channel-card', { hasText: 'LA 1' });
  const rare = page.locator('.channel-card', { hasText: 'Canal desconocido' });
  await expect(la1).toBeVisible();
  await page.waitForTimeout(1200);
  // Asked, not answered yet: neither card shows an icon or initials that would be replaced.
  await expect(page.locator('.monogram-text')).toHaveCount(0);
  await expect(page.locator('.catalog-grid .catalog-image svg')).toHaveCount(0);
  await expect(la1.locator('.catalog-image img')).toHaveAttribute('src', LOGO, { timeout: 5000 });
  await expect(la1.locator('.monogram-text')).toHaveCount(0);
  await expect(rare.locator('.monogram-text')).toHaveText('CD');
});

test('a logo that does not load falls back to the initials', async ({ page }) => {
  await simulate(
    page,
    [card('rota', 'Canal Roto', 'tv', { logo: 'https://rota.invalid/x.png' })],
    {},
  );
  await page.route('https://rota.invalid/**', (route) => route.abort());
  await section(page, /^TV/);
  await expect(
    page.locator('.channel-card', { hasText: 'Canal Roto' }).locator('.monogram-text'),
  ).toHaveText('CR', { timeout: 5000 });
});

test('the film sheet also shows the picture that was found', async ({ page }) => {
  await page.route('**/api/assistant/details', (route) =>
    route.fulfill({ json: { details: null } }),
  );
  await simulate(page, [card('sin-imagen', 'Una película', 'movies')], { 'sin-imagen': POSTER });
  await section(page, /^Películas/);
  const without = page.locator('.channel-card', { hasText: 'Una película' });
  await expect(without.locator('.catalog-image img')).toHaveAttribute('src', POSTER, {
    timeout: 5000,
  });
  await page.getByRole('button', { name: 'Ver ficha de Una película' }).click();
  await expect(page.locator('.title-dialog img[src="' + POSTER + '"]').first()).toBeVisible();
});
