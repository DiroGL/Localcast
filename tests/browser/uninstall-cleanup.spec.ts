import { test, expect } from '@playwright/test';

test('uninstall cleanup clears only Localcast browser data after an authenticated preparation', async ({
  page,
  request,
}) => {
  const boot = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': boot.token };
  const id = '1234567890abcdef1234567890abcdef';
  const denied = await request.post('/api/uninstall/prepare', { data: { id } });
  expect(denied.status()).toBe(403);
  const unprepared = await request.get('/limpiar-datos?request=' + id);
  expect(unprepared.status()).toBe(403);
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('localcast-progress:test', '123,456v');
    localStorage.setItem('localcast-catalog-sort', 'recent');
    localStorage.setItem('unrelated-application', 'preserve');
  });
  const prepared = await request.post('/api/uninstall/prepare', { headers, data: { id } });
  expect(prepared.ok()).toBe(true);
  const wrongId = await request.post('/api/uninstall/browser-cleaned', {
    headers,
    data: { id: 'wrong' },
  });
  expect(wrongId.status()).toBe(400);
  await page.goto('/limpiar-datos?request=' + id);
  await expect(
    page.getByRole('heading', { name: 'Datos del navegador eliminados.' }),
  ).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('localcast-progress:test'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('localcast-catalog-sort'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('unrelated-application'))).toBe('preserve');
  expect((await (await request.get('/api/uninstall/status')).json()).done).toBe(true);
});
