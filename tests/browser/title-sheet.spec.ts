import { test, expect, type Page } from '@playwright/test';
import { mockCatalogImages } from './images.js';

// Data and provider are simulated: the sheets do not depend on the catalogue that is loaded.
const series = {
  itemType: 'series',
  id: 'sheet-series',
  name: 'Serie de prueba (2026)',
  group: 'Series',
  category: 'series',
  logo: 'https://img.invalid/serie.jpg',
  year: 2026,
  favorite: false,
  episodeCount: 5,
  seasonCount: 1,
};
const film = (id: string, name: string) => ({
  itemType: 'channel',
  id,
  name,
  group: 'Cine',
  category: 'movies',
  kind: 'vod',
  logo: null,
  year: 2025,
  favorite: false,
});
const details = {
  plot: 'Una farera descubre que cada amanecer falta alguien.',
  genres: ['Misterio'],
  cast: ['Lucía Herrán'],
  director: 'Marta Quiroga',
  year: '2026',
  minutes: 112,
  rating: null,
  poster: 'https://img.invalid/cartel.jpg',
  backdrop: 'https://img.invalid/fondo.jpg',
};

async function simulate(page: Page) {
  await mockCatalogImages(page);
  let release!: () => void;
  const provider = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/library?*', (route) => {
    const category = new URL(route.request().url()).searchParams.get('category');
    const items =
      category === 'series'
        ? [series]
        : category === 'movies'
          ? [film('with-sheet', 'Con ficha'), film('without-sheet', 'Sin datos')]
          : [];
    return route.fulfill({
      json: { items, total: items.length, page: 1, pages: 1, globalSearch: false },
    });
  });
  await page.route('**/api/series/sheet-series', (route) =>
    route.fulfill({ json: { ...series, seasons: [{ number: 1, count: 5 }] } }),
  );
  await page.route('**/api/assistant/ratings', (route) => route.fulfill({ json: { ratings: {} } }));
  await page.route('**/api/assistant/details', async (route) => {
    await provider;
    const { id } = route.request().postDataJSON();
    await route.fulfill({ json: { details: id === 'without-sheet' ? null : details } });
  });
  await page.goto('/');
  return release;
}

const section = (page: Page, name: RegExp) =>
  page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name })
    .click();

test('the seasons of a series appear first and its synopsis and pictures arrive later', async ({
  page,
}) => {
  const answer = await simulate(page);
  await section(page, /^Series/);
  await page.getByRole('button', { name: `Abrir serie ${series.name}` }).click();
  await expect(page.locator('.season-card')).toBeVisible();
  await expect(page.getByRole('status', { name: 'Buscando la sinopsis' })).toBeVisible();
  const hero = page.locator('.title-hero');
  // The picture of the card is there before the provider answers, and it is not replaced.
  await expect(hero.locator('.title-poster')).toHaveAttribute('src', series.logo);
  answer();
  await expect(hero.getByRole('heading', { name: series.name })).toBeVisible();
  await expect(hero.locator('.title-plot')).toHaveText(details.plot);
  await expect(hero.locator('.title-poster')).toHaveAttribute('src', series.logo);
  await expect(hero.locator('.title-backdrop img')).toHaveAttribute('src', details.backdrop);
  await expect(hero).toContainText('Lucía Herrán');
});

test('resting on a film asks for its sheet before it is opened', async ({ page }) => {
  const answer = await simulate(page);
  answer();
  await section(page, /^Películas/);
  const asked = page.waitForRequest('**/api/assistant/details');
  await page.locator('.channel-card', { hasText: 'Con ficha' }).hover();
  await asked;
  await page.getByRole('button', { name: 'Ver ficha de Con ficha' }).click();
  const dialog = page.getByRole('dialog', { name: 'Con ficha' });
  // Already answered: nothing is left to wait for when the sheet opens.
  await expect(dialog.locator('.title-plot')).toHaveText(details.plot, { timeout: 500 });
  await expect(dialog.getByRole('status', { name: 'Buscando la sinopsis' })).toHaveCount(0);
});

test('a series also opens from its picture, which is most of the card', async ({ page }) => {
  await simulate(page);
  await section(page, /^Series/);
  const card = page.locator('.collection-card', { hasText: series.name });
  // A real click at a point of the picture, not on the button under it.
  await card.locator('.card-top').click({ position: { x: 60, y: 80 } });
  await expect(page.locator('.season-card')).toBeVisible();
});

test('a film opens its sheet without losing the buttons to watch and emit', async ({ page }) => {
  const answer = await simulate(page);
  answer();
  await section(page, /^Películas/);
  await expect(page.getByRole('button', { name: 'Ver yo Con ficha' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Emitir Con ficha' })).toBeVisible();
  const open = page.getByRole('button', { name: 'Ver ficha de Con ficha' });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Con ficha' });
  await expect(dialog).toContainText(details.plot);
  await expect(dialog).toContainText('1 h 52 min');
  await expect(dialog.getByRole('button', { name: 'Ver yo' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Emitir' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await page.getByRole('button', { name: 'Ver ficha de Sin datos' }).click();
  const empty = page.getByRole('dialog', { name: 'Sin datos' });
  await expect(empty).toContainText('El proveedor no tiene sinopsis de este título.');
  await expect(empty.locator('.title-poster, .title-backdrop, .title-plot')).toHaveCount(0);
});
