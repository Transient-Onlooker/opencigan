import { expect, test } from '@playwright/test';

test('standalone navigation links retain their target and keyboard focus', async ({ page }) => {
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ok' } }));
  for (const [path, targets, selector = '.page-nav-link'] of [
    ['/status.html', ['/']],
    ['/admin/', ['/']],
    ['/analytics.html', ['./', './access-logs.html']],
    ['/access-logs.html', ['./', './analytics.html']],
    ['/webhooks.html', ['./?view=settings'], '.settings-return'],
  ]) {
    await page.goto(path);
    const links = page.locator(selector);
    await expect(links).toHaveCount(targets.length);
    for (let i = 0; i < targets.length; i++) {
      const link = links.nth(i);
      await expect(link).toHaveAttribute('href', targets[i]);
      await link.focus();
      await expect(link).toBeFocused();
      await expect(link).toHaveCSS('text-decoration-line', 'none');
      expect(await link.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none');
    }
  }
});

test('standalone pages follow the saved theme and link back to the site', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of ['/embed-builder.html', '/analytics.html', '/access-logs.html', '/webhooks.html']) {
    await page.goto(path);
    for (const [preference, expected] of [['dark', 'dark'], ['light', 'light'], ['system', 'dark']]) {
      await page.evaluate((value) => localStorage.setItem('opensigan-theme', value), preference);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', expected);
      await expect(page.locator('html')).toHaveCSS('background-color', expected === 'dark' ? 'rgb(17, 17, 17)' : 'rgb(255, 255, 255)');
    }
    await expect(page.locator('a[href="./"]').first()).toBeVisible();
    for (const width of [320, 800, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} at ${width}px`).toBeLessThanOrEqual(width);
    }
  }
});
