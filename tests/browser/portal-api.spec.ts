import { test, expect } from '@playwright/test';
import { mockCatalogImages } from './images.js';

test('API-servidor previews origins without the playlist and requires approval', async ({
  page,
}) => {
  await mockCatalogImages(page);
  const endpoint = 'https://config.example/list';
  await page.route('**/api/playlists/portals', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ endpoint });
    await route.fulfill({ json: { origins: ['https://one.example:2053'] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.locator('#playlist-link').fill('https://provider.example/get.php?password=example');
  await page.locator('#api-servidor').fill(endpoint);
  const download = page.getByRole('button', { name: 'Descargar e importar' });
  await expect(download).toBeDisabled();
  await page.getByRole('button', { name: 'Consultar portales' }).click();
  await page.getByRole('checkbox', { name: 'https://one.example:2053' }).check();
  await expect(download).toBeEnabled();
  await page.locator('#api-servidor').fill(endpoint + '/new');
  await expect(download).toBeDisabled();
  await page.locator('#api-servidor').clear();
  await expect(download).toBeEnabled();
});
