import { expect, test } from '@playwright/test';

test('offline settings remain usable and expose a direct suggestions link without loading the inline form', async ({ page, context, browserName }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build hides suggestions');
  test.skip(browserName === 'webkit' && process.platform === 'win32', 'Playwright WebKit does not consistently emulate service-worker offline requests on Windows.');
  let suggestionRequests = 0;
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/v1/suggestions')) suggestionRequests++; });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.goto('/?view=settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
  await expect(page.locator('a[href="/suggestions.html"]')).toBeVisible();
  expect(suggestionRequests).toBe(0);
});
