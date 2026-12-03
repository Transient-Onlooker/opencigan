import { expect, test } from '@playwright/test';

test('settings disclosures keep native toggling and honor reduced and disabled motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/suggestions') return route.fulfill({ json: { suggestions: [], nextCursor: null } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/?view=settings');

  const generalSettings = page.locator('#settings-panel .settings-cards > details').nth(1);
  const summary = generalSettings.locator(':scope > summary');
  const animationsToggle = generalSettings.locator('input[type="checkbox"]');
  await summary.click();
  await expect(generalSettings).toHaveAttribute('open', '');

  const suggestions = page.locator('details.suggestions');
  await expect(suggestions).toBeVisible();
  const suggestionsSummary = suggestions.locator(':scope > summary');
  await suggestionsSummary.click();
  await expect(suggestions).toHaveAttribute('open', '');
  await expect.poll(() => suggestionsSummary.evaluate((element) => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');
  await suggestionsSummary.click();
  await expect(suggestions).not.toHaveAttribute('open', '');

  await expect.poll(() => summary.evaluate((element) => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await animationsToggle.uncheck();
  await expect.poll(() => summary.evaluate((element) => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');

  await summary.click();
  await expect(generalSettings).not.toHaveAttribute('open', '');
  await summary.click();
  await expect(generalSettings).toHaveAttribute('open', '');
  await animationsToggle.check();
});

