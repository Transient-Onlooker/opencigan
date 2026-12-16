import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('settings links to suggestions without lazy-loading its UI or calling the API', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build hides suggestions');
  let apiRequests = 0, suggestionChunks = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/suggestions')) apiRequests++;
    if (/\/assets\/Suggestions-.*\.js/.test(request.url())) suggestionChunks++;
  });
  await page.goto('/?view=settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
  const entry = page.locator('a[href="/suggestions.html"]');
  await expect(entry).toBeVisible();
  await expect.poll(() => apiRequests).toBe(0);
  await expect.poll(() => suggestionChunks).toBe(0);
  await entry.click();
  await expect(page).toHaveURL(/\/suggestions\.html$/);
});

test('standalone public list recovers after an API failure', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build hides suggestions');
  let requests = 0;
  await page.route('**/api/v1/suggestions**', route => {
    requests++;
    if (requests === 1) return route.fulfill({ status: 503, json: { code: 'suggestions_unavailable' } });
    return route.fulfill({ json: { suggestions: [{ id: 'recovered', title: 'Recovered suggestion', description: 'Synthetic result' }], nextCursor: null } });
  });
  await page.goto('/suggestions.html');
  await page.getByLabel('Language / 언어').selectOption('en');
  await expect(page.getByText('Could not load public suggestions.')).toBeVisible();
  await page.getByRole('button', { name: 'Reload suggestions' }).click();
  await expect(page.getByText('Recovered suggestion', { exact: true })).toBeVisible();
  expect(requests).toBe(2);
});
