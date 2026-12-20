import { test, expect } from '@playwright/test';

test('admin workspace uses the available width without a nested frame', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { visitors: 0, sessions: 0, pageViews: 0, apiRequests: 0, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await expect(page.locator('#admin-content #results')).toBeVisible();
  for (const width of [320, 390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('iframe')).toHaveCount(0);
    const geometry = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, main: document.querySelector('main').getBoundingClientRect().width }));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.width);
    expect(geometry.main).toBeGreaterThanOrEqual(width - 34);
  }
});

test('leaving analytics discards an in-flight response and clears its token', async ({ page }) => {
  let count = 0, release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  await page.route('**/api/v1/admin/analytics?**', async route => {
    if (++count === 1) return route.fulfill({ json: { daily: [], routes: [] } });
    started();
    await pending;
    await route.fulfill({ json: { visitors: 99, sessions: 0, pageViews: 1, apiRequests: 0, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] } }).catch(() => {});
  });
  await page.route('**/api/v1/status', route => route.fulfill({ json: { status: 'ok', scope: 'process liveness' } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await requestStarted;
  await page.getByRole('button', { name: '서비스 상태' }).click();
  release();
  await expect(page.getByText('백엔드 프로세스 응답 정상')).toBeVisible();
  await expect(page.locator('#admin-content #token')).toHaveCount(0);
  await expect(page.locator('#admin-content #metrics')).toHaveCount(0);
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  await expect(page.locator('#admin-content')).toBeEmpty();
});

test('school usage auto refresh is opt-in and stops when locked', async ({ page }) => {
  const days = [];
  await page.clock.install();
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/school-usage?**', route => {
    days.push(new URL(route.request().url()).searchParams.get('days'));
    return route.fulfill({ json: { start_day: '2026-11-21', end_day: '2026-11-27', retention_days: 7, has_more: false, items: [] } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect(page.locator('#admin-content [role="status"]')).toContainText('0개 항목');
  const refresh = page.getByLabel('자동 갱신');
  await expect(refresh).toHaveValue('0');
  await page.clock.fastForward(60000);
  expect(days).toEqual([null]);
  const custom = page.getByLabel('직접 입력 (일)', { exact: false });
  await custom.fill('3');
  const apply = page.getByRole('button', { name: '조회', exact: true });
  await apply.click();
  await expect.poll(() => days).toEqual([null, '3']);
  await expect(apply).toBeEnabled();
  await custom.fill('99');
  await refresh.selectOption('60');
  await page.clock.fastForward(60000);
  await expect.poll(() => days).toEqual([null, '3', '3']);
  await expect(custom).toHaveValue('99');
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  await page.clock.fastForward(120000);
  expect(days).toEqual([null, '3', '3']);
  await expect(page.locator('#admin-content')).toBeEmpty();
});

test('school usage restores applied period and refresh within the unlocked session only', async ({ page }) => {
  const days = [];
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/school-usage?**', route => {
    days.push(new URL(route.request().url()).searchParams.get('days'));
    return route.fulfill({ json: { start_day: '2026-11-21', end_day: '2026-11-27', retention_days: 7, items: [] } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect(page.locator('#admin-content [role="status"]')).toContainText('0개 항목');
  await page.getByLabel('직접 입력 (일)', { exact: false }).fill('5');
  await page.getByRole('button', { name: '조회', exact: true }).click();
  await expect.poll(() => days).toEqual([null, '5']);
  await page.getByLabel('자동 갱신').selectOption('60');
  await page.getByRole('button', { name: '개요 · 이용 통계', exact: true }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect.poll(() => days).toEqual([null, '5', '5']);
  await expect(page.getByLabel('직접 입력 (일)', { exact: false })).toHaveValue('5');
  await expect(page.getByLabel('자동 갱신')).toHaveValue('60');
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect.poll(() => days).toEqual([null, '5', '5', null]);
  await expect(page.getByLabel('자동 갱신')).toHaveValue('0');
});

test('school usage localizes its report without translating school data', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('opensigan-locale', 'en'));
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/school-usage?**', route => route.fulfill({ json: {
    items: [{ datatype: 'timetable', school_id: '123:가상고', school_name: '가상고', requests: 4 }],
    retention_days: 7, start_day: '2026-11-01', end_day: '2026-11-07',
  } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('test-token');
  await page.getByRole('button', { name: /^(잠금 해제|Unlock)$/ }).click();
  await page.getByRole('button', { name: /^(학교별 조회|Usage by school)$/ }).click();
  const panel = page.locator('#admin-content');
  await expect(panel.getByRole('heading', { name: 'Usage by school' })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Requests' })).toBeVisible();
  await expect(panel.getByRole('cell', { name: '가상고', exact: true })).toBeVisible();
});

test('school usage hides the unverified name embedded in timetable identifiers', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/school-usage?**', route => route.fulfill({ json: {
    start_day: '2026-11-21', end_day: '2026-11-27', has_more: false,
    items: [
      { datatype: 'timetable', school_id: '123:미확인학교', school_name: null, requests: 12 },
      { datatype: 'timetable', school_id: '456:확인된학교', school_name: '확인된학교', requests: 8 },
      { datatype: 'timetable', school_id: 'school-code:비정상 이름', school_name: null, requests: 2 },
      { datatype: 'meals', school_id: 'B10:9876543', school_name: null, requests: 4 },
    ],
  } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();

  const table = page.locator('#admin-content table');
  await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText(['시간표', '이름 미확인', '123', '12']);
  await expect(table.getByRole('row').nth(2).getByRole('cell')).toHaveText(['시간표', '확인된학교', '456:확인된학교', '8']);
  await expect(table.getByRole('row').nth(3).getByRole('cell')).toHaveText(['시간표', '이름 미확인', '식별자 미확인', '2']);
  await expect(table.getByRole('row').nth(4).getByRole('cell')).toHaveText(['급식', '이름 미확인', 'B10:9876543', '4']);
  await expect(page.getByText('미확인학교', { exact: true })).toHaveCount(0);
  await expect(page.getByText('비정상 이름', { exact: true })).toHaveCount(0);
  await expect(page.locator('.school-bar')).toHaveCount(4);
});

test('school usage auto refresh skips an in-flight request and stops on navigation', async ({ page }) => {
  let requests = 0, release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.clock.install();
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/status', route => route.fulfill({ json: { status: 'ok', scope: 'process liveness' } }));
  await page.route('**/api/v1/admin/school-usage?**', async route => {
    requests++;
    if (requests === 2) await pending;
    await route.fulfill({ json: { start_day: '2026-11-21', end_day: '2026-11-27', has_more: false, items: [] } }).catch(() => {});
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect(page.locator('#admin-content [role="status"]')).toContainText('0개 항목');
  await page.getByLabel('자동 갱신').selectOption('60');
  await page.clock.fastForward(60000);
  await expect.poll(() => requests).toBe(2);
  await page.clock.fastForward(60000);
  expect(requests).toBe(2);
  await page.getByRole('button', { name: '서비스 상태' }).click();
  release();
  await page.clock.fastForward(120000);
  expect(requests).toBe(2);
  await expect(page.getByRole('button', { name: '서비스 상태' })).toHaveAttribute('aria-pressed', 'true');
});

test('dense route chart details fit the viewport and keep the applied period', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 320, height: 720 } });
  try {
    const page = await context.newPage();
    await page.clock.install();
    let requests = 4889;
    const routeName = '/api/v1/timetable/' + 'long-path-'.repeat(10);
    await page.route('**/api/v1/admin/analytics?**', (route) => {
      const days = Number(new URL(route.request().url()).searchParams.get('days'));
      return route.fulfill({ json: {
        visitors: 1, sessions: 1, pageViews: 1, apiRequests: requests, periodDays: days, daily: [],
        routes: [
          { route: routeName, requests, errors: 0, avg_ms: 32.5, cache_observed: requests, cache_hits: requests, cache_misses: 0 },
          { route: '/api/v1/meals', requests: 0, errors: 0, cache_observed: 0 },
        ],
      } });
    });
    await page.goto('/admin/');
    await page.locator('#admin-token').fill('example-admin-token');
    await page.getByRole('button', { name: '잠금 해제' }).click();
    const chart = page.locator('.admin-chart').filter({ has: page.getByRole('heading', { name: 'API 경로별 캐시 비율 (%)', exact: true }) });
    const hit = chart.getByRole('button', { name: /100%/ });
    const tooltip = chart.getByRole('tooltip');
    for (const width of [320, 1280, 1920]) {
      await page.setViewportSize({ width, height: 720 });
      await hit.tap();
      await expect(tooltip).toContainText(routeName);
      await expect(tooltip).toContainText('최근 30일');
      await expect(tooltip).toContainText('100%');
      expect((await chart.locator('svg').boundingBox()).width).toBeLessThanOrEqual(660);
      const bounds = await tooltip.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
    }
    await chart.getByRole('button', { name: /미관측/ }).first().focus();
    await expect(tooltip).toContainText('미관측');
    await page.locator('#days').selectOption('7');
    await page.locator('#load').click();
    await expect(tooltip).toHaveCount(0);
    await hit.hover();
    await expect(tooltip).toContainText('최근 7일');
    await page.locator('#auto-refresh').selectOption('60');
    requests = 5001;
    await page.clock.fastForward(60_000);
    await expect(hit).toHaveAccessibleName(/5001건/);
    // The pointer may enter the replacement mark after rerender; if it does,
    // the visible details must already describe the refreshed data.
    if (await tooltip.count()) await expect(tooltip).toContainText('적중 5001건 / 관측 5001건');
    await hit.tap();
    await expect(tooltip).toContainText('최근 7일');
    await expect(tooltip).toContainText('적중 5001건 / 관측 5001건');
  } finally {
    await context.close();
  }
});

test('admin login, charts, navigation and lock keep credentials out of URLs and storage', async ({ page }) => {
  const requests = [];
  await page.route('**/api/v1/admin/analytics?**', async (route) => {
    requests.push(route.request().headers().authorization);
    await route.fulfill({ json: {
      visitors: 2, sessions: 3, pageViews: 4, apiRequests: 5, apiErrorRate: 0,
      apiAverageMs: 10, droppedApiEvents: 0,
      daily: [{ day: '2026-11-27', visitors: 2, sessions: 3, page_views: 4, api_requests: 5 }],
      routes: [{ route: '/api/v1/timetable', requests: 5, errors: 0, avg_ms: 10 }],
      apiHourly: [{ hour: '2026-11-27T13:00:00+09:00', requests: 5, errors: 0, upstream_errors: 0, overload_errors: 0, cache_hits: 3, stale_responses: 0 }],
    } });
  });
  await page.route('**/api/v1/admin/suggestions?**', async (route) => {
    await route.fulfill({ json: { suggestions: [{ id: 'a'.repeat(24), title: '<b>테스트</b>', description: '설명', context: null, status: 'pending', created_at: '2026-11-27', reviewed_at: null, merged_into: null, reviewer_note: null }], nextCursor: null } });
  });
  await page.route('**/api/v1/status', async (route) => route.fulfill({ json: { status: 'ok', scope: 'process liveness' } }));
  await page.route('**/api/v1/admin/school-usage?**', async (route) => route.fulfill({ json: { start_day: '2026-11-21', end_day: '2026-11-27', has_more: false, items: [{ datatype: 'timetable', school_id: '123:샘플학교', school_name: '샘플학교', requests: 12 }] } }));
  await page.goto('/admin/');
  await expect(page.locator('#admin-workspace')).toBeHidden();
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  const analytics = page.locator('#admin-content');
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(analytics.locator('#charts svg')).toHaveCount(7);
  const hourly = analytics.locator('.admin-chart').filter({ has: page.getByRole('heading', { name: '시간별 API 요청', exact: true }) });
  const mark = hourly.getByRole('button').first();
  await mark.focus();
  await expect(hourly.getByRole('tooltip')).toContainText('KST');
  await mark.press('Escape');
  await expect(hourly.getByRole('tooltip')).toHaveCount(0);
  await mark.press('Enter');
  await expect(hourly.getByRole('tooltip')).toBeVisible();
  await expect(analytics.locator('#metrics').getByText('미제공')).toHaveCount(7);
  expect(requests).toEqual(['Bearer example-admin-token', 'Bearer example-admin-token']);
  await page.getByRole('button', { name: '접속 로그' }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('#admin-content #filter-form')).toBeVisible();
  await expect(page.locator('#admin-content #token')).toBeEmpty();
  await page.getByRole('button', { name: '기능 제안' }).click();
  await expect(page.getByRole('heading', { name: '<b>테스트</b>' })).toBeVisible();
  await expect(page.locator('#admin-content b')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '승인', exact: true })).toBeEnabled();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: '승인', exact: true }).click();
  await expect(page.getByRole('heading', { name: '<b>테스트</b>' })).toBeVisible();
  await page.getByRole('button', { name: '서비스 상태' }).click();
  await expect(page.getByText('백엔드 프로세스 응답 정상')).toBeVisible();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect(page.getByRole('cell', { name: '샘플학교', exact: true })).toBeVisible();
  await expect(page.locator('.school-bar')).toHaveCount(1);
  await page.getByRole('button', { name: '시간표 관측' }).click();
  if (process.env.VITE_HISTORY_STATS_ENABLED === '1') {
    await expect(page.locator('#admin-content').locator('#history-stats-section')).toBeVisible();
  } else {
    await expect(page.getByText('시간표 관측 통계가 이 배포에서 활성화되지 않았습니다.')).toBeVisible();
  }
  await page.getByRole('button', { name: '이상 접근' }).click();
  if (process.env.VITE_ACCESS_ANOMALIES_ENABLED === '1') {
    await expect(page.locator('#admin-content').locator('#anomaly-review')).toBeVisible();
  } else {
    await expect(page.getByText('이상 접근 검토가 이 배포에서 활성화되지 않았습니다.')).toBeVisible();
  }
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('#admin-content')).toBeEmpty();
  await expect(page.locator('#admin-token')).toBeEmpty();
  expect(page.url()).not.toContain('example-admin-token');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('example-admin-token');
});

test('rejects invalid admin credentials without showing a workspace', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', (route) => route.fulfill({ status: 401, json: { code: 'unauthorized' } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('invalid-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await expect(page.locator('#admin-state')).toHaveText('관리자 토큰을 확인해 주세요.');
  await expect(page.locator('#admin-workspace')).toBeHidden();
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('reports analytics rate limits after authentication', async ({ page }) => {
  let count = 0;
  await page.route('**/api/v1/admin/analytics?**', (route) => {
    count++;
    return count === 1 ? route.fulfill({ json: { daily: [], routes: [] } }) : route.fulfill({ status: 429, json: { code: 'rate_limited' } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await expect(page.locator('#admin-content').locator('#state')).toHaveText('요청이 많아요. 잠시 후 다시 시도해 주세요.');
});

test('can authenticate using access logs if analytics is unavailable', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', (route) => route.fulfill({ status: 503, json: { code: 'analytics_disabled' } }));
  const headers = [];
  await page.route('**/api/v1/admin/access-logs?**', (route) => {
    headers.push(route.request().headers().authorization);
    return route.fulfill({ json: { items: [], next_cursor: null, limit: 1, has_more: false } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await expect(page.locator('#admin-workspace')).toBeVisible();
  await page.getByRole('button', { name: '접속 로그' }).click();
  await expect(page.locator('#admin-content #token')).toBeEmpty();
  await page.locator('#search-btn').click();
  await expect.poll(() => headers).toEqual(['Bearer example-admin-token', 'Bearer example-admin-token']);
});

test('limits school usage periods to the configured retention and explains disabled storage', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  let schoolRequests = 0;
  await page.route('**/api/v1/admin/school-usage?**', route => {
    schoolRequests++;
    return schoolRequests === 1
      ? route.fulfill({ json: { period_days: 2, retention_days: 2, start_day: '2026-11-27', end_day: '2026-11-28', has_more: false, items: [] } })
      : route.fulfill({ status: 503, json: { error: '접속 로그가 비활성화되어 있습니다', code: 'access_logs_disabled' } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  const period = page.getByLabel('조회 기간');
  await expect(period.locator('option')).toHaveCount(2);
  await period.selectOption('1');
  await page.getByRole('button', { name: '조회', exact: true }).click();
  await expect(page.locator('#admin-content').getByRole('status')).toHaveText('학교별 조회 통계가 이 배포에서 비활성화되어 있습니다.');
});

test('school usage accepts a custom number of days within retention', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  const days = [];
  await page.route('**/api/v1/admin/school-usage?**', route => {
    days.push(new URL(route.request().url()).searchParams.get('days'));
    return route.fulfill({ json: { period_days: 7, retention_days: 30, start_day: '2026-11-22', end_day: '2026-11-28', has_more: false, items: [] } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await expect(page.getByLabel('직접 입력 (일)')).toHaveAttribute('max', '30');
  await page.getByLabel('직접 입력 (일)').fill('12');
  await page.getByRole('button', { name: '조회', exact: true }).click();
  await expect.poll(() => days.at(-1)).toBe('12');
});

test('archive pages through anonymous daily totals and clears on lock', async ({ page }) => {
  await page.clock.install();
  let latestRequests = 0;
  let olderRequests = 0;
  await page.route('**/api/v1/admin/analytics?**', route => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.has('archive')) return route.fulfill({ json: { daily: [], routes: [] } });
    const older = query.has('before');
    if (older) olderRequests++;
    else latestRequests++;
    return route.fulfill({ json: { next_before: older ? null : '2026-11-01', items: [{
      day: older ? '2026-10-31' : '2026-11-01', page_views: 12, api_requests: 20, api_errors: 1,
      average_ms: 15, cache_observed: 10, cache_hits: 6, cache_misses: 3, cache_stale: 1,
    }] } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '장기 이용 통계' }).click();
  await expect(page.locator('#admin-content')).toContainText('2026-11-01');
  const auto = page.getByLabel('최신 페이지 자동 갱신');
  await expect(auto).toHaveValue('0');
  await auto.selectOption('60');
  await page.clock.fastForward(60_000);
  await expect.poll(() => latestRequests).toBe(2);
  await expect(page.getByRole('button', { name: '다음 페이지' })).toBeEnabled();
  await page.getByRole('button', { name: '다음 페이지' }).click();
  await expect(page.locator('#admin-content')).toContainText('2026-10-31');
  await page.clock.fastForward(60_000);
  expect(latestRequests).toBe(2);
  expect(olderRequests).toBe(1);
  await page.getByRole('button', { name: '현재 페이지 새로고침' }).click();
  await expect.poll(() => olderRequests).toBe(2);
  await expect(page.getByRole('button', { name: '이전 페이지' })).toBeEnabled();
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  await expect(page.locator('#admin-content')).toBeEmpty();
  await page.clock.fastForward(60_000);
  expect(latestRequests).toBe(2);
  expect(olderRequests).toBe(2);
});

test('archive uses the saved language for controls and totals', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('opensigan-locale', 'en'));
  await page.route('**/api/v1/admin/analytics?**', route => new URL(route.request().url()).searchParams.has('archive')
    ? route.fulfill({ json: { next_before: null, items: [{ day: '2026-11-01', page_views: 2, api_requests: 3,
      api_errors: 0, average_ms: 10, cache_observed: 2, cache_hits: 1, cache_misses: 1, cache_stale: 0 }] } })
    : route.fulfill({ json: { daily: [], routes: [] } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('test-token');
  await page.getByRole('button', { name: /^(잠금 해제|Unlock)$/ }).click();
  await page.getByRole('button', { name: /^(장기 이용 통계|Long-term usage)$/ }).click();
  const panel = page.locator('#admin-content');
  await expect(panel.getByLabel('Auto-refresh latest page')).toHaveValue('0');
  await expect(panel.getByRole('columnheader', { name: 'API requests' })).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('Page 1 · 1 day');
  await expect(panel.getByRole('cell', { name: '2026-11-01' })).toBeVisible();
});

test('can authenticate using suggestions if analytics and access logs are unavailable', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', (route) => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/v1/admin/access-logs?**', (route) => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/v1/admin/suggestions?**', (route) => route.fulfill({ json: { suggestions: [], nextCursor: null } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '기능 제안' }).click();
  await expect(page.getByText('제안이 없습니다.')).toBeVisible();
});

test('admin navigation and authentication feedback follow the saved site language', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('opensigan-locale', 'en'));
  let allowed = false;
  await page.route('**/api/v1/admin/analytics?**', route => allowed
    ? route.fulfill({ json: { daily: [], routes: [] } })
    : route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/v1/status', route => route.fulfill({ json: { status: 'ok', scope: 'process liveness' } }));
  await page.goto('/admin/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Administration' })).toBeVisible();
  const token = page.getByLabel('Administrator token');
  await token.fill('example-admin-token');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('#admin-state')).toHaveText('Check the administrator token.');
  allowed = true;
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('button', { name: 'Service status' }).click();
  await expect(page.getByText('The backend is responding.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.locator('#admin-state')).toHaveText('Locked.');
  await expect(token).toHaveValue('');
});

test('admin sign-in and menu can be operated with the keyboard', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/v1/admin/analytics?**', (route) => route.fulfill({ json: { visitors: 0, sessions: 0, pageViews: 0, apiRequests: 0, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] } }));
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ok', scope: 'process liveness' } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').focus();
  await page.keyboard.type('example-admin-token');
  await page.keyboard.press('Enter');
  await expect(page.locator('#admin-workspace')).toBeVisible();
  await page.getByRole('button', { name: '서비스 상태' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('백엔드 프로세스 응답 정상')).toBeVisible();
  const view = page.locator('#admin-content .admin-view');
  await expect(view).toHaveCSS('animation-name', 'admin-view-reveal');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(view).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => {
    localStorage.setItem('opensigan-animations', 'off');
    window.dispatchEvent(new StorageEvent('storage', { key: 'opensigan-animations' }));
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(view).toHaveCSS('animation-name', 'none');
  await page.getByRole('button', { name: '잠금', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#admin-token')).toBeFocused();
});

test('locking discards an in-flight analytics request', async ({ page }) => {
  let seen = 0;
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/v1/admin/analytics?**', async (route) => {
    seen++;
    if (seen > 1) await waiting;
    await route.fulfill({ json: { visitors: 1, sessions: 1, pageViews: 1, apiRequests: 1, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] } }).catch(() => {});
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await expect.poll(() => seen).toBe(2);
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  release();
  await expect(page.locator('#admin-workspace')).toBeHidden();
  await expect(page.locator('#admin-content')).toBeEmpty();
});

test('switching menus discards a delayed school usage response', async ({ page }) => {
  let release;
  let markStarted;
  let markFinished;
  const waiting = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { markStarted = resolve; });
  const finished = new Promise(resolve => { markFinished = resolve; });
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/school-usage?**', async route => {
    markStarted();
    await waiting;
    await route.fulfill({ json: { start_day: '2026-11-21', end_day: '2026-11-27', has_more: false, items: [{ datatype: 'timetable', school_id: '123:test', school_name: '늦은 학교 결과', requests: 12 }] } }).catch(() => {});
    markFinished();
  });
  await page.route('**/api/v1/status', route => route.fulfill({ json: { status: 'ok', scope: 'process liveness' } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  await started;
  await page.getByRole('button', { name: '서비스 상태' }).click();
  release();
  await finished;
  await expect(page.getByText('백엔드 프로세스 응답 정상')).toBeVisible();
  await expect(page.getByText('늦은 학교 결과')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '서비스 상태' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '학교별 조회' })).toHaveAttribute('aria-pressed', 'false');
});

test('suggestion actions require confirmation and report failed writes', async ({ page }) => {
  const item = { id: 'a'.repeat(24), title: '제안', description: '내용', context: null, status: 'pending', created_at: '2026-11-27', reviewed_at: null, merged_into: null, reviewer_note: null, public_listing_enabled: 0 };
  let writes = 0;
  await page.route('**/api/v1/admin/analytics?**', (route) => route.fulfill({ json: { visitors: 0, sessions: 0, pageViews: 0, apiRequests: 0, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] } }));
  await page.route(/\/api\/v1\/admin\/suggestions(?:[/?].*)?$/, (route) => {
    if (route.request().method() === 'PATCH' || route.request().method() === 'DELETE') {
      writes++;
      return route.fulfill({ status: 503, json: { code: 'unavailable' } });
    }
    return route.fulfill({ json: { suggestions: [item], nextCursor: null } });
  });
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '기능 제안' }).click();
  await expect(page.getByRole('heading', { name: '제안', exact: true })).toBeVisible();
  const listing = page.getByRole('checkbox', { name: '승인된 제안 목록에 답변과 이슈 표시' });
  await expect(listing).toHaveCSS('width', '18px');
  await expect(listing).toHaveCSS('height', '18px');
  const label = listing.locator('..');
  await expect(label).toHaveCSS('display', 'flex');
  expect((await label.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await label.getByText('승인된 제안 목록에 답변과 이슈 표시').click();
  await expect(listing).toBeChecked();
  await listing.focus();
  await listing.press('Space');
  await expect(listing).not.toBeChecked();
  expect(writes).toBe(0);
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  expect(writes).toBe(0);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '승인', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '변경을 저장하지 못했습니다.' })).toBeVisible();
  expect(writes).toBe(1);
  await expect(page.getByRole('heading', { name: '제안', exact: true })).toBeVisible();
});

test('suggestion review localizes actions but leaves submissions unchanged', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('opensigan-locale', 'en'));
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/suggestions?**', route => route.fulfill({ json: {
    suggestions: [{ id: 'b'.repeat(24), title: '새 기능', description: '제안 본문', context: null, status: 'pending', created_at: '2026-11-27', reviewed_at: null, merged_into: null, reviewer_note: null }],
    nextCursor: null,
  } }));
  await page.goto('/admin/');
  await page.getByLabel('Administrator token').fill('example-admin-token');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('button', { name: 'Feature suggestions' }).click();
  await expect(page.getByRole('heading', { name: 'Manage suggestions' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '새 기능' })).toBeVisible();
  const message = new Promise(resolve => page.once('dialog', async (dialog) => {
    await dialog.dismiss();
    resolve(dialog.message());
  }));
  await page.getByRole('button', { name: 'Delete' }).click();
  expect(await message).toBe('Delete “새 기능”? This cannot be undone.');
  await expect(page.getByText('제안 본문')).toBeVisible();
});

test('enabled history and anomaly views use the shared token', async ({ page }) => {
  test.skip(process.env.VITE_HISTORY_STATS_ENABLED !== '1' || process.env.VITE_ACCESS_ANOMALIES_ENABLED !== '1', 'Optional administrator views are disabled in this build');
  await page.route('**/api/v1/admin/analytics?**', (route) => route.fulfill({ json: { visitors: 0, sessions: 0, pageViews: 0, apiRequests: 0, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/history-stats?**', route => route.fulfill({ json: { observed: false, totalChanges: null } }));
  await page.route('**/api/v1/admin/access-anomalies?**', route => route.fulfill({ json: { findings: [] } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-admin-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '시간표 관측' }).click();
  const history = page.locator('#admin-content');
  await expect(history.locator('#history-stats-section')).toBeVisible();
  await expect(history.locator('#token')).toBeEmpty();
  await history.locator('#history-school').fill('1:Example');
  await history.locator('#history-week').fill('2026-11-23');
  const historyRequest = page.waitForRequest('**/api/v1/admin/history-stats?**');
  await history.locator('#history-stats-load').click();
  expect((await historyRequest).headers().authorization).toBe('Bearer example-admin-token');
  await page.getByRole('button', { name: '이상 접근' }).click();
  const anomalies = page.locator('#admin-content');
  await expect(anomalies.locator('#anomaly-review')).toBeVisible();
  await expect(anomalies.locator('#token')).toBeEmpty();
  const anomalyRequest = page.waitForRequest('**/api/v1/admin/access-anomalies?**');
  await anomalies.locator('#anomaly-submit').click();
  expect((await anomalyRequest).headers().authorization).toBe('Bearer example-admin-token');
  await expect(page.locator('iframe')).toHaveCount(0);
});
