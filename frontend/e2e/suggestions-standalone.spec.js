import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const suggestionId = 'a'.repeat(24);
const lookupToken = 'b'.repeat(43);
const credentialsKey = 'opencigan:suggestion-author-credential';

async function seedSavedSuggestion(page) {
  await page.addInitScript(({ key, id, token }) => {
    localStorage.setItem(key, JSON.stringify([{ id, token }]));
  }, { key: credentialsKey, id: suggestionId, token: lookupToken });
}

function mockSuggestionsApi(page, requests) {
  return page.route('**/api/v1/suggestions**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push({ url: request.url(), headers: request.headers() });

    if (url.pathname.endsWith(`/${suggestionId}`)) {
      return route.fulfill({ json: {
        id: suggestionId,
        title: 'Synthetic saved suggestion',
        description: 'Synthetic private description',
        context: null,
        status: 'pending',
      } });
    }

    return route.fulfill({ json: {
      suggestions: [{ id: 'public-example', title: 'Synthetic public suggestion', description: 'Synthetic public description' }],
      nextCursor: null,
    } });
  });
}

test('suggestion disclosures support keyboard and reduced motion', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are disabled.');
  await mockSuggestionsApi(page, []);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/suggestions.html');
  await page.locator('.suggestion-sections button').last().click();
  const indicators = page.locator('.suggestions summary');
  await expect(indicators).toHaveCount(2);
  for (const summary of [indicators.last(), indicators.first()]) {
    await expect(summary).toBeVisible();
    const arrow = () => summary.evaluate(el => getComputedStyle(el, '::after').transform);
    const before = await arrow();
    expect(before).not.toBe('none');
    expect(await summary.evaluate(el => getComputedStyle(el, '::after').transitionDuration)).toBe('0s');
    await summary.press('Enter');
    await expect.poll(arrow).not.toBe(before);
    await summary.press('Space');
    await expect.poll(arrow).toBe(before);
    await expect(summary).toBeFocused();
  }
});

test('standalone suggestion navigation has a touch target and visible keyboard focus', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are disabled.');
  await mockSuggestionsApi(page, []);
  await page.goto('/suggestions.html');
  const back = page.getByRole('link', { name: /설정으로 돌아가기/ });
  expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await back.focus();
  await expect(back).toBeFocused();
  expect(await back.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
  const selected = page.getByRole('button', { name: '공개 제안' });
  await selected.focus();
  await expect(selected).toBeFocused();
  expect(await selected.evaluate(el => getComputedStyle(el).zIndex)).toBe('1');
});

test('settings link opens the standalone page with public suggestions selected by default', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are explicitly disabled in this build.');
  await seedSavedSuggestion(page);
  const requests = [];
  await mockSuggestionsApi(page, requests);

  await page.goto('/?view=settings');
  const standaloneLink = page.getByRole('link', { name: '제보 화면 열기' });
  await expect(standaloneLink).toHaveAttribute('href', /suggestions\.html/);
  await standaloneLink.click();
  await expect(page).toHaveURL(/\/suggestions\.html$/);
  await expect(page.getByRole('button', { name: '공개 제안' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '내 제보' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Synthetic public suggestion', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic saved suggestion', { exact: true })).not.toBeVisible();
  await expect(page.getByRole('link', { name: /설정으로 돌아가기/ })).toHaveAttribute('href', /\?view=settings/);

  const initialOwnRequests = requests.filter(({ url }) => new URL(url).pathname.endsWith(`/${suggestionId}`));
  expect(initialOwnRequests).toHaveLength(0);

  await page.getByRole('button', { name: '내 제보' }).click();
  await expect(page.getByRole('button', { name: '내 제보' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Synthetic saved suggestion', { exact: true })).toBeVisible();

  const ownRequests = requests.filter(({ url }) => new URL(url).pathname.endsWith(`/${suggestionId}`));
  expect(ownRequests.length).toBeGreaterThan(0);
  for (const request of requests) {
    expect(request.url).not.toContain(lookupToken);
    expect(request.headers.authorization ?? '').toBe(
      new URL(request.url).pathname.endsWith(`/${suggestionId}`) ? `Bearer ${lookupToken}` : '',
    );
  }
  expect(await page.evaluate(() => location.href)).not.toContain(lookupToken);
  expect(await page.evaluate(() => JSON.stringify(performance.getEntriesByType('resource').map(({ name }) => name))))
    .not.toContain(lookupToken);

  await page.getByRole('link', { name: /설정으로 돌아가기/ }).click();
  await expect(page).toHaveURL(/\?view=settings$/);
});

test('direct entry shows public suggestions first and loads saved submissions only after selecting My submissions', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are explicitly disabled in this build.');
  await seedSavedSuggestion(page);
  const requests = [];
  await mockSuggestionsApi(page, requests);

  await page.goto('/suggestions.html');
  await expect(page.getByRole('button', { name: '공개 제안' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Synthetic public suggestion', { exact: true })).toBeVisible();
  await expect.poll(() => requests.some(({ url }) => new URL(url).pathname.endsWith(`/${suggestionId}`))).toBe(false);

  await page.getByRole('button', { name: '내 제보' }).click();
  await expect(page.getByText('Synthetic saved suggestion', { exact: true })).toBeVisible();
  const authorRequest = requests.find(({ url }) => new URL(url).pathname.endsWith(`/${suggestionId}`));
  expect(authorRequest).toBeTruthy();
  expect(new URL(authorRequest.url).search).toBe('');
  expect(authorRequest.url).not.toContain(lookupToken);
  expect(authorRequest.headers.authorization).toBe(`Bearer ${lookupToken}`);
  await expect(page).toHaveURL(/\/suggestions\.html$/);
});

test('a new suggestion remains available under My submissions after returning', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are explicitly disabled in this build.');
  await page.route('**/api/v1/suggestions**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST') return route.fulfill({ status: 201, json: { id: suggestionId, token: lookupToken } });
    if (url.pathname.endsWith(`/${suggestionId}`)) return route.fulfill({ json: { id: suggestionId, title: 'Synthetic new suggestion', description: 'Synthetic detail', status: 'pending' } });
    return route.fulfill({ json: { suggestions: [], nextCursor: null } });
  });
  await page.goto('/suggestions.html');
  await page.getByLabel('제목', { exact: true }).fill('Synthetic new suggestion');
  await page.getByLabel('내용', { exact: true }).fill('Synthetic detail');
  await page.getByRole('button', { name: '제안 보내기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '제안을 접수했어요' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '내 제보' }).click();
  await expect(page.getByText('Synthetic new suggestion', { exact: true })).toBeVisible();
  expect(page.url()).not.toContain(lookupToken);
});

async function expectUnstoredSubmissionToBeShown(page) {
  await page.goto('/suggestions.html');
  await page.locator('.submit input').fill('Synthetic unsaved suggestion');
  await page.locator('.submit textarea').first().fill('Synthetic lookup details stay visible');
  await page.locator('.submit button[type="submit"]').click();

  await expect(page.locator('.suggestion-sections button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.author-lookup')).toBeVisible();
  await expect(page.locator('.author-lookup input').nth(0)).toHaveValue(suggestionId);
  await expect(page.locator('.author-lookup input[type="password"]')).toHaveValue(lookupToken);
  await expect(page.locator('.submit input')).toHaveValue('');
}

test('a successful submission opens My submissions when localStorage rejects credential writes', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are explicitly disabled in this build.');
  await page.addInitScript((key) => {
    const originalSetItem = Storage.prototype.setItem;
    Object.defineProperty(Storage.prototype, 'setItem', {
      configurable: true,
      value(name, value) {
        if (name === key) throw new DOMException('Synthetic storage quota failure', 'QuotaExceededError');
        return originalSetItem.call(this, name, value);
      },
    });
  }, credentialsKey);
  let submissions = 0;
  await page.route('**/api/v1/suggestions**', route => {
    if (route.request().method() === 'POST') {
      submissions++;
      return route.fulfill({ status: 201, json: { id: suggestionId, token: lookupToken } });
    }
    return route.fulfill({ json: { suggestions: [], nextCursor: null } });
  });

  await expectUnstoredSubmissionToBeShown(page);
  expect(submissions).toBe(1);
});

test('a full browser retains an unsaved receipt across changes in another tab', async ({ page, context }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Suggestions are explicitly disabled in this build.');
  await page.addInitScript(({ key, count }) => {
    const credentials = Array.from({ length: count }, (_, index) => ({
      id: String(index).padStart(24, '0'),
      token: String(index).padStart(43, '0'),
    }));
    localStorage.setItem(key, JSON.stringify(credentials));
  }, { key: credentialsKey, count: 20 });
  let submissions = 0;
  await page.route('**/api/v1/suggestions**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST') {
      submissions++;
      return route.fulfill({ status: 201, json: { id: suggestionId, token: lookupToken } });
    }
    if (url.pathname !== '/api/v1/suggestions') {
      const id = url.pathname.split('/').pop();
      return route.fulfill({ json: { id, title: 'Synthetic saved suggestion', description: 'Synthetic detail', status: 'pending' } });
    }
    return route.fulfill({ json: { suggestions: [], nextCursor: null } });
  });

  await expectUnstoredSubmissionToBeShown(page);
  expect(submissions).toBe(1);
  const other = await context.newPage();
  await other.route('**/api/v1/**', route => route.fulfill({ json: { suggestions: [], nextCursor: null } }));
  try {
    await other.goto('/suggestions.html');
    await other.evaluate(key => {
      const entries = JSON.parse(localStorage.getItem(key));
      entries.shift();
      localStorage.setItem(key, JSON.stringify(entries));
    }, credentialsKey);
    const saved = page.getByLabel('이 브라우저에 보관한 제보');
    await expect(saved.locator('option')).toHaveCount(20);
    await expect(page.getByLabel('제보 ID', { exact: true })).toHaveValue(suggestionId);
    await expect(page.getByLabel('조회 토큰', { exact: true })).toHaveValue(lookupToken);
    await expect(page.getByRole('button', { name: 'ID와 토큰 복사' })).toBeEnabled();

    // An actual removal of the selected saved item must still clear it.
    const storedId = String(1).padStart(24, '0');
    await saved.selectOption(storedId);
    await expect(page.getByLabel('제보 ID', { exact: true })).toHaveValue(storedId);
    await other.evaluate(({ key, id }) => {
      const entries = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify(entries.filter(entry => entry.id !== id)));
    }, { key: credentialsKey, id: storedId });
    await expect(page.getByLabel('제보 ID', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('조회 토큰', { exact: true })).toHaveValue('');
  } finally { await other.close(); }
});
