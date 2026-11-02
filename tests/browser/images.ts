import type { Page } from '@playwright/test';

export async function mockCatalogImages(page: Page) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.resourceType() === 'image' && !request.url().startsWith('http://127.0.0.')) {
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" rx="8" fill="#e4eee6"/><text x="60" y="53" text-anchor="middle" font-family="sans-serif" font-size="25" fill="#245837">TV</text></svg>',
      });
    } else await route.continue();
  });
}
