import { expect, test } from '@playwright/test';

test('online navigation uses the current shell instead of cached legacy markup', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit' && process.platform === 'win32', 'Playwright WebKit does not consistently emulate service-worker offline requests on Windows.');
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('opencigan-shell-'));
    if (!name) throw new Error('Shell cache was not installed');
    const cache = await caches.open(name);
    await cache.put('/', new Response('<button id="legacy-shell">옛 즐겨찾기</button>', {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }));
  });

  await page.goto('/?shell=online');
  await expect(page.locator('.calendar-menu').getByRole('button', { name: '설정', exact: true })).toBeVisible();
  await expect(page.locator('#legacy-shell')).toHaveCount(0);

  await context.setOffline(true);
  await page.goto('/?shell=offline');
  await expect(page.locator('#legacy-shell')).toBeVisible();
});
