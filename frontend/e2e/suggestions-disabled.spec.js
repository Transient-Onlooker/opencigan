import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('the disabled build hides suggestions and does not query the API', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED !== '0', 'Requires the explicitly disabled build');
  let requests = 0;
  await page.route('**/api/v1/suggestions**', (route) => {
    requests++;
    return route.fulfill({ json: { suggestions: [] } });
  });
  await page.goto('/?view=settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
  await expect(page.locator('.suggestions')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '제보 화면 열기' })).toHaveCount(0);
  await page.goto('/suggestions.html');
  await expect(page.getByRole('status')).toHaveText('제안 기능을 현재 이용할 수 없어요.');
  await expect(page.locator('.suggestions')).toHaveCount(0);
  expect(requests).toBe(0);
});
