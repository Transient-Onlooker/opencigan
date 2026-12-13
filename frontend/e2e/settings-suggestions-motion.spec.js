import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('settings search and footer link to the standalone suggestions page', async ({ page }) => {
  let requests = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/suggestions')) requests++;
  });
  await page.goto('/?view=settings');
  const search = page.locator('#settings-panel input[type="search"]');
  await search.fill('suggestion');
  const result = page.locator('#settings-panel a[href="/suggestions.html"]');
  await expect(result).toBeVisible();
  await result.focus();
  await expect(result).toBeFocused();
  await expect(result).toHaveAttribute('href', '/suggestions.html');
  const footerLink = page.locator('footer a[href="/suggestions.html"]');
  await expect(footerLink).toBeVisible();
  await expect(footerLink).toHaveAttribute('href', '/suggestions.html');
  expect(requests).toBe(0);
  await result.click();
  await expect(page).toHaveURL(/\/suggestions\.html$/);
});

test('standalone suggestion form actions retain visible keyboard focus and target size', async ({ page }) => {
  await page.route('**/api/v1/suggestions**', route => route.fulfill({ json: { suggestions: [], nextCursor: null } }));
  await page.goto('/suggestions.html');
  await page.getByLabel('Language / 언어').selectOption('en');
  const suggestions = page.locator('.suggestions');
  const searchButton = suggestions.locator('.search button');
  const submitButton = suggestions.locator('.submit button[type="submit"]');
  await suggestions.getByRole('searchbox').focus();
  await page.keyboard.press('Tab');
  await expect(searchButton).toBeFocused();
  const searchStyle = await searchButton.evaluate(element => ({
    height: element.getBoundingClientRect().height,
    outline: getComputedStyle(element).outlineStyle,
  }));
  const submitHeight = await submitButton.evaluate(element => element.getBoundingClientRect().height);
  expect(searchStyle.outline).not.toBe('none');
  expect(searchStyle.height).toBeGreaterThanOrEqual(44);
  expect(submitHeight).toBeGreaterThanOrEqual(44);
});

test('settings disclosures keep native toggling and honor reduced and disabled motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?view=settings');
  const generalSettings = page.locator('#settings-panel .settings-cards > details')
    .filter({ has: page.getByText('일반 설정', { exact: true }) });
  const summary = generalSettings.locator(':scope > summary');
  const animationsToggle = generalSettings.locator('input[type="checkbox"]');
  await summary.click();
  await expect(generalSettings).toHaveAttribute('open', '');
  await expect.poll(() => summary.evaluate(element => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await animationsToggle.uncheck();
  await expect.poll(() => summary.evaluate(element => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');
  await summary.click();
  await expect(generalSettings).not.toHaveAttribute('open', '');
  await summary.click();
  await expect(generalSettings).toHaveAttribute('open', '');
  await animationsToggle.check();
});
