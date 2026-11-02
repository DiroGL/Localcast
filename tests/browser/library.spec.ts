import { test, expect } from '@playwright/test';
import { mockCatalogImages } from './images.js';

test('TV folders, series seasons, numeric episodes, sorting and global search work together', async ({
  page,
  request,
}) => {
  await mockCatalogImages(page);
  await page.goto('/');
  await expect(page.locator('.channel-card').first()).toBeVisible({ timeout: 60000 });
  await page.getByLabel('Ordenar contenido').selectOption('source');
  await page.getByLabel('Ordenar carpetas').selectOption('name-desc');
  const descending = await page.locator('.group-button').first().getAttribute('title');
  await page.getByLabel('Ordenar carpetas').selectOption('name-asc');
  expect(await page.locator('.group-button').first().getAttribute('title')).not.toBe(descending);
  const response = await (await request.get('/api/library?category=series')).json();
  const selected =
    response.items.find((item: { seasonCount: number }) => item.seasonCount > 1) ??
    response.items[0];
  expect(selected.itemType).toBe('series');
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  // Start from a known star state, then exercise the series card and Favorites navigation.
  await request.post('/api/favorite', { headers, data: { id: selected.id, favorite: false } });
  await page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name: /^Series/ })
    .click();
  await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(selected.name);
  await page
    .getByRole('button', { name: `Añadir a favoritos: ${selected.name}`, exact: true })
    .click();
  await page
    .getByRole('button', { name: `Quitar de favoritos: ${selected.name}`, exact: true })
    .waitFor();
  await page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name: /^Favoritos/ })
    .click();
  await expect(
    page.getByRole('button', { name: `Abrir serie ${selected.name}`, exact: true }),
  ).toBeVisible();
  const favorites = await (await request.get('/api/library?favorites=1')).json();
  expect(favorites.items.find((item: { id: string }) => item.id === selected.id).itemType).toBe(
    'series',
  );
  await page.getByRole('button', { name: `Abrir serie ${selected.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Quitar serie de favoritos', exact: true }).click();
  await page.getByRole('button', { name: 'Añadir serie a favoritos', exact: true }).waitFor();
  if (selected.favorite) {
    await page.getByRole('button', { name: 'Añadir serie a favoritos', exact: true }).click();
    await page.getByRole('button', { name: 'Quitar serie de favoritos', exact: true }).waitFor();
  }
  await page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name: /^TV/ })
    .click();
  await page.locator('.group-button').first().click();
  await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(selected.name);
  await expect(page.getByRole('heading', { name: 'Resultados en todo el catálogo' })).toBeVisible();
  await page.getByRole('button', { name: `Abrir serie ${selected.name}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: selected.name, exact: true })).toBeVisible();
  await expect(page.getByLabel('Ordenar contenido')).toHaveValue('name-asc');
  await page.getByLabel('Ordenar contenido').selectOption('name-asc');
  const detail = await (await request.get(`/api/series/${selected.id}`)).json();
  const season =
    detail.seasons.find((value: { number: number }) => value.number > 0) ?? detail.seasons[0];
  const label =
    season.number === 0
      ? 'Especiales'
      : season.number === -1
        ? 'Sin temporada'
        : `Temporada ${season.number}`;
  await page
    .locator('.season-card')
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
  await expect(page.getByRole('heading', { name: 'Episodios', exact: true })).toBeVisible();
  const episodes = await (
    await request.get(`/api/catalog?series=${selected.id}&season=${season.number}`)
  ).json();
  await expect(page.locator('.channel-card h3').first()).toHaveText(episodes.items[0].name);
  const episode = episodes.items[0];
  await expect(page.locator('.channel-card .favorite-button')).toHaveCount(0);
  await page.evaluate((id) => localStorage.setItem(`localcast-progress:${id}`, '123'), episode.id);
  await page.reload();
  await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(selected.name);
  await page.getByRole('button', { name: `Abrir serie ${selected.name}`, exact: true }).click();
  await page
    .locator('.season-card')
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
  const episodeCard = page
    .locator('.channel-card')
    .filter({ has: page.getByRole('heading', { name: episode.name, exact: true }) });
  await expect(episodeCard.locator('.watch-progress')).toHaveCount(1);
  await expect(episodeCard.locator('.watch-progress.in-progress')).toHaveText(
    'Ver yo · Pendiente · 02:03',
  );
  await episodeCard
    .getByRole('button', { name: `Marcar como visto (Ver yo): ${episode.name}`, exact: true })
    .click();
  await expect(episodeCard.locator('.watch-progress.watched')).toHaveText('Ver yo · Visto');
  await episodeCard
    .getByRole('button', { name: `Marcar como no visto (Ver yo): ${episode.name}`, exact: true })
    .click();
  await expect(episodeCard.locator('.watch-progress.in-progress')).toHaveText(
    'Ver yo · Pendiente · 02:03',
  );
  const storageTab = await page.context().newPage();
  try {
    await storageTab.goto('/api/health');
    await storageTab.evaluate(
      (id) => localStorage.setItem(`localcast-progress:${id}`, ',456'),
      episode.id,
    );
    await expect(episodeCard.locator('.watch-progress')).toHaveCount(1);
    await expect(episodeCard.locator('.stream-progress')).toHaveText('Emitir · Pendiente · 07:36');
    await expect(episodeCard.locator('.local-progress')).toHaveCount(0);
    await storageTab.evaluate(
      (id) => localStorage.setItem(`localcast-progress:${id}`, '123,456'),
      episode.id,
    );
    await expect(episodeCard.locator('.watch-progress')).toHaveCount(2);
    await expect(episodeCard.locator('.local-progress')).toHaveText('Ver yo · Pendiente · 02:03');
    await expect(episodeCard.locator('.local-progress')).toHaveCSS('color', 'rgb(167, 214, 255)');
    await expect(episodeCard.locator('.stream-progress')).toHaveCSS('color', 'rgb(216, 189, 255)');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('button', { name: 'Abrir menú', exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.locator('.sidebar').evaluate((element) => element.getBoundingClientRect().right),
      )
      .toBeLessThanOrEqual(0);
    await episodeCard.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: 'artifacts/progreso-separado-mobile.png',
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
  } finally {
    await storageTab.evaluate(
      (id) => localStorage.removeItem(`localcast-progress:${id}`),
      episode.id,
    );
    await storageTab.close();
  }
  await page.getByLabel('Ordenar contenido').selectOption('name-desc');
  const reversed = await (
    await request.get(`/api/catalog?series=${selected.id}&season=${season.number}&sort=name-desc`)
  ).json();
  await expect(page.locator('.channel-card h3').first()).toHaveText(reversed.items[0].name);
  await page.screenshot({ path: 'artifacts/serie-episodios.png', fullPage: false });
  const tv = await (await request.get('/api/library?category=tv&sort=source')).json();
  await page.getByRole('searchbox', { name: 'Buscar contenido' }).fill(tv.items[0].name);
  await expect(page.getByRole('heading', { name: 'Resultados en todo el catálogo' })).toBeVisible();
  await expect(
    page.locator('.channel-card h3').filter({ hasText: tv.items[0].name }).first(),
  ).toBeVisible();
  await page.screenshot({ path: 'artifacts/busqueda-global.png', fullPage: false });
  await page
    .getByRole('navigation', { name: 'Navegación principal' })
    .getByRole('button', { name: /^Películas/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Películas', exact: true })).toBeVisible();
  await page.getByLabel('Ordenar contenido').selectOption('year');
  const movies = await (await request.get('/api/library?category=movies&sort=year')).json();
  await expect(page.locator('.channel-card h3').first()).toHaveText(movies.items[0].name);
});
