import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('a timed out submission keeps its draft and saved lookup while search still works', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  const saved = { id: 'a'.repeat(24), token: 'b'.repeat(43) };
  await page.addInitScript(({ id, token }) => {
    sessionStorage.setItem('opencigan:suggestion-author-credential', JSON.stringify([{ id, token }]));
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => {
      if (!window.captureSubmissionDeadline || ms !== 10_000) return timeout(ms);
      window.captureSubmissionDeadline = false;
      const controller = new AbortController();
      window.expireSubmissionDeadline = () => controller.abort(new DOMException('Request timed out', 'TimeoutError'));
      return controller.signal;
    };
  }, saved);
  let submissions = 0;
  let releaseResponse;
  const delayed = new Promise(resolve => { releaseResponse = resolve; });
  await page.route('**/api/v1/suggestions**', async (route) => {
    if (route.request().method() === 'POST') {
      submissions++;
      await delayed;
      return route.fulfill({ status: 201, json: { id: 'c'.repeat(24), token: 'd'.repeat(43) } }).catch(() => {});
    }
    if (new URL(route.request().url()).pathname.endsWith(saved.id)) {
      return route.fulfill({ json: { id: saved.id, status: 'pending', title: 'Saved suggestion', description: 'Original' } });
    }
    const q = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: { suggestions: q === 'result'
      ? [{ id: 'search', title: 'Search result', description: 'Result' }] : [] } });
  });
  try {
    await page.goto('/suggestions.html');
    await page.getByLabel('Language / 언어').selectOption('en');
    await page.getByLabel('Title', { exact: true }).fill('Draft title');
    await page.getByLabel('Description', { exact: true }).fill('Draft description');
    await page.evaluate(() => { window.captureSubmissionDeadline = true; });
    await page.getByRole('button', { name: 'Send suggestion' }).click();
    await expect.poll(() => submissions).toBe(1);
    await expect(page.getByRole('button', { name: 'Send suggestion' })).toBeDisabled();
    await page.getByLabel('Search public suggestions').fill('result');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText('Search result', { exact: true })).toBeVisible();
    await page.evaluate(() => window.expireSubmissionDeadline());
    // WebKit may defer settling an intercepted request until its handler finishes.
    releaseResponse();
    await expect(page.getByText('Could not confirm receipt. Your draft is still here.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send suggestion' })).toBeEnabled();
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Draft title');
    await expect(page.getByLabel('Description', { exact: true })).toHaveValue('Draft description');
    await page.getByRole('button', { name: /My submissions|내 제보/ }).click();
    await expect(page.getByRole('heading', {name: 'Saved suggestion', exact: true })).toBeVisible();
    expect(submissions).toBe(1);
  } finally {
    releaseResponse();
  }
});

test('suggestions follow the selected language without translating user content', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  await page.route('**/api/v1/suggestions**', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { code: 'duplicate_suggestion' } })
    : route.fulfill({ json: { suggestions: [{ id: '1', title: '급식 개선', description: '원본 내용', context: null }], nextCursor: null } }));
  await page.goto('/suggestions.html');
  await page.getByLabel('Language / 언어').selectOption('en');
  await expect(page.getByText('급식 개선')).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill('Example');
  await page.getByLabel('Description', { exact: true }).fill('Example description');
  await page.getByRole('button', { name: 'Send suggestion' }).click();
  await expect(page.locator('.suggestions > div > [role="status"]')).toHaveText('A similar suggestion was submitted recently.');
  await page.getByLabel('Language / 언어').selectOption('ko');
  await expect(page.locator('.suggestions > div > [role="status"]')).toHaveText('비슷한 제안이 최근에 접수됐어요.');
});

test('suggestion UI is hidden when the API is disabled', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  let requests = 0;
  await page.route('**/api/v1/suggestions**', async (route) => {
    requests++;
    await route.fulfill({ status: 503, json: { code: 'suggestions_disabled' } });
  });
  await page.goto('/suggestions.html');
  await expect(page.getByRole('status')).toHaveText('제안 기능을 현재 이용할 수 없어요.');
  await expect(page.locator('.suggestions')).toHaveCount(0);
  await expect.poll(() => requests).toBeGreaterThan(0);
});

test('enabled suggestions search and submit safely', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  let submissions = 0, searched = false;
  await page.route('**/api/v1/suggestions**', async (route) => {
    if (route.request().method() === 'POST') {
      submissions++;
      return route.fulfill(submissions === 1
        ? { status: 409, json: { code: 'duplicate_suggestion' } }
        : { status: 201, json: { id: 'a'.repeat(24), token: 'b'.repeat(43) } });
    }
    if (new URL(route.request().url()).searchParams.get('q') === '검색어') searched = true;
    await route.fulfill({ json: { suggestions: [{ id: '1', title: '<img src=x onerror=alert(1)>', description: '공개 제안', context: null, public_response: '<script>unsafe()</script>', issue_url: 'https://github.com/Transient-Onlooker/opencigan/issues/321' }], nextCursor: null } });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/suggestions.html');
  await expect(page.getByText('<img src=x onerror=alert(1)>')).toBeVisible();
  await expect(page.locator('.suggestions img')).toHaveCount(0);
  await expect(page.getByText('공개 답변: <script>unsafe()</script>', { exact: true })).toBeVisible();
  await expect(page.locator('.suggestions script')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '관련 이슈 보기' })).toHaveAttribute('href', 'https://github.com/Transient-Onlooker/opencigan/issues/321');
  await page.getByLabel('공개 제안 검색').fill('검색어');
  await expect(page.getByRole('button', { name: '검색', exact: true }).locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await page.getByRole('button', { name: '검색', exact: true }).click();
  await expect.poll(() => searched).toBe(true);
  await page.getByLabel('제목', { exact: true }).fill('새 기능');
  await page.getByLabel('내용', { exact: true }).fill('설명');
  await page.getByRole('button', { name: '제안 보내기' }).click();
  await expect(page.locator('.suggestions > div > [role="status"]')).toContainText('비슷한 제안');
  await page.getByRole('button', { name: '제안 보내기' }).click();
  await expect(page.locator('.suggestions > div > [role="status"]')).toContainText('접수했어요');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('enabled build keeps the settings entry when the API is unavailable', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  let requests = 0;
  await page.route('**/api/v1/suggestions**', route => { requests++; return route.fulfill({ status: 503, json: { code: 'suggestions_disabled' } }); });
  await page.goto('/?view=settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
  const entry = page.locator('a[href="/suggestions.html"]');
  await expect(entry).toBeVisible();
  await expect.poll(() => requests).toBe(0);
  await entry.click();
  await expect(page).toHaveURL(/\/suggestions\.html$/);
  await expect(page.getByRole('status')).toBeVisible();
  await expect.poll(() => requests).toBeGreaterThan(0);
});
test('more results keep the submitted keyword until a new search is applied', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  const requests = [];
  await page.route('**/api/v1/suggestions?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const q = params.get('q'), cursor = params.get('cursor');
    requests.push({ q, cursor });
    const suggestions = q ? [{ id: `${q}-${cursor}`, title: `${q} ${cursor ? '다음' : '첫'} 결과`, description: '합성 자료' }] : [];
    return route.fulfill({ json: { suggestions, nextCursor: q === '급식' && !cursor ? '20' : null } });
  });
  await page.goto('/suggestions.html');
  const query = page.getByLabel('공개 제안 검색');
  const search = page.getByRole('button', { name: '검색', exact: true });
  await query.fill('급식');
  await search.click();
  await expect(page.getByText('급식 첫 결과')).toBeVisible();
  await query.fill('시간표');
  await page.getByRole('button', { name: '더 보기', exact: true }).click();
  await expect(page.getByText('급식 다음 결과')).toBeVisible();
  expect(requests.at(-1)).toEqual({ q: '급식', cursor: '20' });
  await search.click();
  await expect(page.getByText('시간표 첫 결과')).toBeVisible();
  await expect(page.getByText('급식 첫 결과')).toHaveCount(0);
  expect(requests.at(-1)).toEqual({ q: '시간표', cursor: null });
});

for (const initialFailure of ['503', 'network']) {
  test(`initial ${initialFailure} leaves suggestion lookup and list retry available`, async ({ page }) => {
    test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
    let requests = 0;
    await page.route('**/api/v1/suggestions?*', async (route) => {
      if (++requests === 1) {
        if (initialFailure === 'network') return route.abort('failed');
        return route.fulfill({ status: 503, json: { code: 'suggestions_unavailable' } });
      }
      return route.fulfill({ json: { suggestions: [{ id: 'a'.repeat(24), title: '복구 후 제안', description: '합성 자료' }], nextCursor: null } });
    });
    await page.goto('/suggestions.html');
    await expect(page.getByRole('alert', { name: '' }).filter({ hasText: '공개 제안 목록을 불러오지 못했어요.' })).toBeVisible();
    await expect(page.getByRole('button', { name: '공개 제안' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.author-lookup')).toBeHidden();
    await expect(page.getByText('공개된 제안이 없어요.', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '목록 다시 불러오기' }).click();
    await expect(page.getByText('복구 후 제안', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '목록 다시 불러오기' })).toHaveCount(0);
    expect(requests).toBe(2);
  });
}

test('submits a 2000-character Korean suggestion and preserves the draft after HTTP 413', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  const description = '가'.repeat(1998) + '\"\\';
  let posted;
  await page.route('**/api/v1/suggestions**', async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { suggestions: [], nextCursor: null } });
    posted = route.request().postDataJSON();
    return route.fulfill({ status: 413, json: { code: 'payload_too_large' } });
  });
  await page.goto('/suggestions.html');
  await page.getByLabel('제목', { exact: true }).fill('입력 검증');
  const body = page.getByLabel('내용', { exact: true });
  await body.fill(description);
  await page.getByRole('button', { name: '제안 보내기' }).click();
  await expect(page.locator('.suggestions > div > [role="status"]')).toContainText('전체 용량이 너무 커요');
  expect(posted.description).toBe(description);
  await expect(body).toHaveValue(description);
});
test('submitter can retain credentials and privately retrieve public status and response', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  const id = 'a'.repeat(24), token = 'b'.repeat(43);
  const authorRequests = [];
  await page.route('**/api/v1/suggestions**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') return route.fulfill({ status: 201, json: { id, token } });
    const url = new URL(request.url());
    if (url.pathname.endsWith(`/${id}`)) {
      authorRequests.push({ url: request.url(), authorization: request.headers().authorization });
      if (request.headers().authorization !== `Bearer ${token}`) return route.fulfill({ status: 401, json: { code: 'unauthorized' } });
      return route.fulfill({ json: {
        id, title: '<img src=x onerror=alert(1)>', description: 'description', context: null,
        status: 'approved', public_response: '<script>unsafe()</script> Public answer', issue_url: 'https://github.com/example/project/issues/12',
      } });
    }
    return route.fulfill({ json: { suggestions: [], nextCursor: null } });
  });
  await page.goto('/suggestions.html');
  await page.getByLabel('Language / 언어').selectOption('en');
  await page.getByLabel('Title', { exact: true }).fill('Status request');
  await page.getByLabel('Description', { exact: true }).fill('Please review');
  await page.getByRole('button', { name: 'Send suggestion' }).click();
  await expect(page.locator('.suggestions > div > [role="status"]')).toContainText('Suggestion received');
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), 'opencigan:suggestion-author-credential')).toContain(id);
  expect(await page.evaluate(() => location.href)).not.toContain(token);
  expect(await page.evaluate(() => JSON.stringify(performance.getEntriesByType('resource').map((entry) => entry.name)))).not.toContain(token);

  await page.reload();
  await page.getByRole('button', { name: 'My submissions' }).click();
  await expect(page.locator('.own-status')).toContainText('Approved');
  await page.getByText('Copy or restore lookup details', { exact: true }).click();
  await page.getByLabel('Suggestions saved in this browser').selectOption(id);
  await expect(page.getByLabel('Suggestion ID')).toHaveValue(id);
  await expect(page.getByLabel('Lookup token')).toHaveValue(token);
  await page.getByLabel('Lookup token').fill('wrong-token');
  await page.getByRole('button', { name: 'Check status' }).click();
  await expect(page.locator('.author-lookup [role="status"]')).toContainText('Check the ID and token');
  await expect(page.locator('details details .own-status')).toHaveCount(0);
  await page.getByLabel('Lookup token').fill(token);
  await page.getByRole('button', { name: 'Check status' }).click();
  await expect(page.getByRole('heading', { name: '<img src=x onerror=alert(1)>' }).first()).toBeVisible();
  await expect(page.locator('.author-lookup img, .author-lookup script')).toHaveCount(0);
  await expect(page.locator('.own-status').first()).toContainText('Approved');
  await expect(page.locator('.own-status').first()).toContainText('<script>unsafe()</script> Public answer');
  await expect(page.getByRole('link', { name: 'View related issue' }).first()).toHaveAttribute('href', 'https://github.com/example/project/issues/12');
  expect(authorRequests.at(-1).authorization).toBe(`Bearer ${token}`);
  for (const request of authorRequests) {
    expect(new URL(request.url).search).toBe('');
    expect(request.url).not.toContain(token);
  }
});

test('storage failure leaves credentials manually recoverable and rejects unsafe issue links', async ({ page }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  const id = 'c'.repeat(24), token = 'd'.repeat(43);
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'opencigan:suggestion-author-credential') throw new DOMException('Blocked', 'SecurityError');
      return original.call(this, key, value);
    };
  });
  await page.route('**/api/v1/suggestions**', async (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 201, json: { id, token } });
    if (new URL(route.request().url()).pathname.endsWith(`/${id}`)) {
      return route.fulfill({ json: { id, title: 'Manual lookup', description: '', context: null, status: 'pending', public_response: null, issue_url: 'javascript:alert(1)' } });
    }
    return route.fulfill({ json: { suggestions: [], nextCursor: null } });
  });
  await page.goto('/suggestions.html');
  await page.getByLabel('Language / 언어').selectOption('en');
  await page.getByLabel('Title', { exact: true }).fill('Manual lookup');
  await page.getByLabel('Description', { exact: true }).fill('Keep these details');
  await page.getByRole('button', { name: 'Send suggestion' }).click();
  await page.getByRole('button', { name: /My submissions|내 제보/ }).click();
  await expect(page.locator('.author-lookup')).toContainText('Browser storage is unavailable');
  await expect(page.getByLabel('Suggestion ID')).toHaveValue(id);
  await expect(page.getByLabel('Lookup token')).toHaveValue(token);
  await page.getByRole('button', { name: 'Check status' }).click();
  await expect(page.locator('.own-status')).toContainText('Pending review');
  await expect(page.getByRole('link', { name: 'View related issue' })).toHaveCount(0);
});

test('keeps both migrated and newly submitted lookups in a new tab and supports forgetting them', async ({ page: initialPage, context }) => {
  test.skip(process.env.VITE_SUGGESTIONS_ENABLED === '0', 'Explicitly disabled build does not probe');
  let page = initialPage;
  const first = { id: 'a'.repeat(24), token: 'b'.repeat(43) };
  const second = { id: 'c'.repeat(24), token: 'd'.repeat(43) };
  const key = 'opencigan:suggestion-author-credential';
  await page.addInitScript(({ key, first }) => {
    if (localStorage.getItem(key) === null) sessionStorage.setItem(key, JSON.stringify(first));
  }, { key, first });
  await context.route('**/api/v1/suggestions**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') return route.fulfill({ status: 201, json: second });
    const id = new URL(request.url()).pathname.split('/').at(-1);
    const entry = [first, second].find((item) => item.id === id);
    if (!entry) return route.fulfill({ json: { suggestions: [], nextCursor: null } });
    if (request.headers().authorization !== `Bearer ${entry.token}`) return route.fulfill({ status: 401 });
    return route.fulfill({ json: { id, status: 'pending', title: entry === first ? '첫 제안' : '두 번째 제안' } });
  });
  await page.goto('/suggestions.html');
  await page.getByRole('button', { name: /My submissions|내 제보/ }).click();
  await expect(page.getByRole('heading', { name: '첫 제안' })).toBeVisible();
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBeNull();
  await page.getByRole('button', { name: '공개 제안' }).click();
  await page.getByLabel('제목', { exact: true }).fill('다음 개선');
  await page.getByLabel('내용', { exact: true }).fill('두 번째 제안 접수');
  await page.getByRole('button', { name: '제안 보내기' }).click();
  await page.getByRole('button', { name: /My submissions|내 제보/ }).click();
  await expect(page.getByRole('heading', { name: '두 번째 제안' })).toBeVisible();
  await page.close();
  page = await context.newPage();
  await page.goto('/suggestions.html');
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBeNull();
  await page.getByRole('button', { name: /My submissions|내 제보/ }).click();
  await expect(page.getByRole('heading', { name: '첫 제안' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '두 번째 제안' })).toBeVisible();
  await page.getByRole('button', { name: '두 번째 제안 조회 정보 지우기' }).click();
  await page.getByText('조회 정보 복사·불러오기', { exact: true }).click();
  const saved = page.getByLabel('이 브라우저에 보관한 제보');
  await expect(saved.locator('option')).toHaveCount(2);
  await saved.selectOption(first.id);
  await expect(page.getByLabel('조회 토큰')).toHaveValue(first.token);
  await expect(page.getByLabel('조회 토큰')).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: '토큰 보기', exact: true }).press('Enter');
  await expect(page.getByLabel('조회 토큰')).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '토큰 숨기기', exact: true }).press('Space');
  await expect(page.getByLabel('조회 토큰')).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: '조회 정보 모두 지우기' }).click();
  await page.getByRole('button', { name: '모두 지우기', exact: true }).click();
  await expect(page.getByText('이 브라우저에 저장된 제보가 없어요.')).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
});
