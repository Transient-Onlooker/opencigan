import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('settings search opens the suggestion panel without changing the URL', async ({ page }) => {
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/suggestions') return route.fulfill({ json: { suggestions: [], nextCursor: null } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/?view=settings');
  const panel = page.locator('details.suggestions');
  await expect(panel).toBeVisible();
  const originalUrl = page.url();
  await page.getByRole('searchbox', { name: '설정 검색' }).fill('제보');
  await page.getByRole('list', { name: '설정 검색 결과' }).getByRole('button', { name: /만들어주세요/ }).click();
  await expect(panel).toHaveAttribute('open', '');
  await expect(panel.locator(':scope > summary')).toBeFocused();
  expect(page.url()).toBe(originalUrl);
});

test('settings search explains when the suggestion panel is unavailable', async ({ page }) => {
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/suggestions') return route.fulfill({ status: 503, json: { code: 'suggestions_disabled' } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/?view=settings');
  await page.getByRole('searchbox', { name: '설정 검색' }).fill('제보');
  await page.getByRole('list', { name: '설정 검색 결과' }).getByRole('button', { name: /만들어주세요/ }).click();
  await expect(page.getByRole('status').filter({ hasText: '제안 기능을 불러오지 못했어요.' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: '설정 검색' })).toHaveValue('제보');
});

test('suggestion form actions keep visible keyboard focus and consistent sizing', async ({ page }) => {
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/suggestions') return route.fulfill({ json: { suggestions: [], nextCursor: null } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/?view=settings');
  const suggestions = page.locator('details.suggestions');
  await suggestions.locator(':scope > summary').click();
  const search = suggestions.getByRole('button', { name: '검색', exact: true });
  const submit = suggestions.getByRole('button', { name: '제안 보내기' });
  await suggestions.getByRole('searchbox').focus();
  await page.keyboard.press('Tab');
  await expect(search).toBeFocused();
  const searchStyle = await search.evaluate(element => ({ height: element.getBoundingClientRect().height, outline: getComputedStyle(element).outlineStyle }));
  const submitStyle = await submit.evaluate(element => ({ height: element.getBoundingClientRect().height, justify: getComputedStyle(element).justifySelf }));
  expect(searchStyle.outline).not.toBe('none');
  expect(searchStyle.height).toBeGreaterThanOrEqual(44);
  expect(submitStyle.height).toBeGreaterThanOrEqual(44);
  expect(submitStyle.justify).toBe('start');
});

test('settings disclosures keep native toggling and honor reduced and disabled motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/suggestions') return route.fulfill({ json: { suggestions: [], nextCursor: null } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/?view=settings');

  const generalSettings = page.locator('#settings-panel .settings-cards > details')
    .filter({ has: page.getByText('일반 설정', { exact: true }) });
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
  await expect(suggestions.getByRole('searchbox')).toHaveCount(0);

  await expect.poll(() => summary.evaluate((element) => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await animationsToggle.uncheck();
  await expect.poll(() => summary.evaluate((element) => getComputedStyle(element, '::after').transitionDuration)).toBe('0s');

  await summary.click();
  await expect(generalSettings).not.toHaveAttribute('open', '');
  await summary.click();
  await expect(generalSettings).toHaveAttribute('open', '');
  await animationsToggle.check();
  const mealSettings = page.getByText('급식 설정', { exact: true });
  await mealSettings.press('Enter');
  const allergySettings = page.getByText('알레르기 관리', { exact: true });
  await expect(allergySettings).toBeVisible();
  await allergySettings.press('Enter');
  await expect(page.getByLabel('메뉴 표시 방식')).toBeVisible();

  await suggestionsSummary.press('Enter');
  for (const width of [320, 390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(suggestions.getByRole('searchbox')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole('button', { name: '다크 모드로 전환' }).click();
  await suggestions.getByRole('searchbox').fill('시간표');
  const searchCompleted = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/suggestions' && url.searchParams.get('q') === '시간표' && response.ok();
  });
  await suggestions.getByRole('button', { name: '검색', exact: true }).click();
  await searchCompleted;
  await expect(suggestions.getByText('공개된 제안이 없어요.')).toBeVisible();
});
