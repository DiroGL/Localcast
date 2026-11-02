import { test, expect } from '@playwright/test';
import { mockCatalogImages } from './images.js';

test('settings persist adult visibility and refresh folders, search and favorites during playback', async ({
  page,
  request,
}) => {
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': bootstrap.token };
  const original = bootstrap.settings;
  let favoriteId: string | undefined;
  let originalFavorite = false;
  try {
    expect(
      (await request.post('/api/settings', { headers, data: { hideAdult: false } })).ok(),
    ).toBe(true);
    const adult = await (await request.get('/api/library?q=XXX')).json();
    expect(adult.total).toBeGreaterThan(0);
    favoriteId = adult.items[0].id;
    originalFavorite = adult.items[0].favorite;
    await request.post('/api/favorite', { headers, data: { id: favoriteId, favorite: true } });
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
    const toggle = page.getByRole('checkbox', { name: 'Ocultar contenido +18' });
    await expect(toggle).not.toBeChecked();
    expect((await request.post('/api/local/demo', { headers })).ok()).toBe(true);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).local.phase)
      .toBe('live');
    const before = (await (await request.get('/api/status')).json()).local.generation;
    await toggle.check();
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked();
    const saved = await (await request.get('/api/bootstrap')).json();
    expect(saved.settings).toEqual({ ...original, hideAdult: true });
    expect(saved.status.local.generation).toBe(before);
    expect(saved.status.local.phase).toBe('live');
    const groups = await (await request.get('/api/groups')).json();
    expect(groups.some((group: { name: string }) => /XXX|ADULTOS/.test(group.name))).toBe(false);
    expect((await (await request.get('/api/library?q=XXX')).json()).total).toBe(0);
    const favorites = await (await request.get('/api/library?favorites=1')).json();
    expect(favorites.items.some((item: { id: string }) => item.id === favoriteId)).toBe(false);
    // The client cannot bypass the saved preference with a query parameter.
    expect((await (await request.get('/api/catalog?q=XXX&hideAdult=false')).json()).total).toBe(0);
    await page.reload();
    await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    expect((await (await request.get('/api/library?q=XXX')).json()).total).toBe(adult.total);
    const restored = await (await request.get('/api/library?favorites=1')).json();
    expect(restored.items.some((item: { id: string }) => item.id === favoriteId)).toBe(true);
    const invalid = await request.post('/api/settings', { headers, data: { hideAdult: 'false' } });
    expect(invalid.ok()).toBe(false);
  } finally {
    await request.post('/api/local/stop', { headers });
    if (favoriteId)
      await request.post('/api/favorite', {
        headers,
        data: { id: favoriteId, favorite: originalFavorite },
      });
    await request.post('/api/settings', { headers, data: original });
  }
});
