import { test, expect } from '@playwright/test';

test('admin hourly diagnostics show data, support older servers, and clear on lock', async ({ page }) => {
  const summary = {
    visitors: 0, sessions: 0, pageViews: 0, apiRequests: 2, apiErrorRate: 0.5,
    apiAverageMs: 10, droppedApiEvents: 0, cacheObserved: 4, cacheStatuses: { hit: 1, miss: 2, stale: 1 }, daily: [], routes: [
      { route: '/api/v1/timetable', requests: 2, errors: 1, avg_ms: 10, data_failures: 1, overload_errors: 0, unclassified_server_errors: 0, cache_observed: 2, cache_hits: 1, cache_misses: 0, stale_responses: 1 },
      { route: '/api/v1/meals', requests: 1, errors: 0, avg_ms: 5 },
      { route: '/api/v1/schools', requests: 1, errors: 0, avg_ms: 5, cache_observed: 0, cache_hits: 0, cache_misses: 0, stale_responses: 0 },
      { route: '/api/v1/other', requests: 1, errors: 0, avg_ms: 5, cache_observed: 1, cache_hits: 0, stale_responses: 1 },
    ],
    refreshObservations: { school_search: { result: 'failure', observedAt: '2026-11-18T02:00:00+00:00', lastFailureKind: 'provider_response', lastFailureDetail: 'payload', lastFailureFallback: 'none' }, timetable: { result: 'failure', origin: 'calendar', observedAt: '2026-11-18T02:00:00+00:00', lastSuccessAt: '2026-11-18T01:00:00+00:00', lastFailureAt: '2026-11-18T02:00:00+00:00', lastFailureKind: 'http', lastFailureHttpStatus: 502, lastFailureFallback: 'stale', durationMs: 1250 }, meals: { result: 'not_cached', observedAt: '2026-11-18T02:00:00+00:00' } },
    cacheWaitObservations: { timetable: { waitMs: 320, observedAt: '2026-11-18T02:01:00+00:00' } },
    apiHourly: [{ hour: '2026-11-18T11:00:00+09:00', requests: 2, errors: 1,
      upstream_errors: 1, overload_errors: 0 }],
    cacheHourly: [
      { hour: '2026-11-18T11:00:00+09:00', cache_observed: 2, cache_hits: 1, cache_misses: 0, stale_responses: 1 },
      { hour: '2026-11-18T12:00:00+09:00', cache_observed: 0, cache_hits: 0, cache_misses: 0, stale_responses: 0 },
      { hour: '2026-11-18T13:00:00+09:00', cache_observed: 2, cache_hits: 0, cache_misses: 2, stale_responses: 0 },
      { hour: '2026-11-18T14:00:00+09:00' },
    ],
  };
  const sevenDaySummary = {
    ...summary,
    apiRequests: 3,
    refreshObservations: { timetable: { result: 'failure', observedAt: '2026-11-18T02:00:00+00:00', lastFailureAt: '2026-11-18T02:00:00+00:00', lastFailureKind: 'timeout' } },
    cacheObserved: 3,
    cacheStatuses: { hit: 0, miss: 3, stale: 0 },
    cacheHourly: [{ hour: '2026-11-18T11:00:00+09:00', cache_observed: 3, cache_hits: 0, cache_misses: 3, stale_responses: 0 }],
  };
  await page.route('**/api/v1/admin/analytics?*', (route) => {
    const requestedDays = new URL(route.request().url()).searchParams.get('days');
    return route.fulfill({ json: requestedDays === '7' ? sevenDaySummary : summary });
  });
  await page.goto('/analytics.html');
  await page.getByLabel('관리자 토큰').fill('test-token');
  await page.getByRole('button', { name: '조회 / 새로고침' }).click();
  await expect(page.locator('#metrics')).toContainText('시간표 캐시 적중률');
  const cards = page.locator('#metrics > div');
  await expect(cards.filter({ hasText: '캐시 관측 응답' })).toContainText('4');
  await expect(cards.filter({ hasText: '시간표 캐시 적중률' })).toContainText('25.0%');
  await expect(cards.filter({ hasText: '캐시 미스' })).toContainText('2');
  await expect(cards.filter({ hasText: '이전 캐시 반환' })).toContainText('1');
  const table = page.getByRole('region', { name: '시간대별 API 상태 표' });
  await expect(table).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('2026-11-18 11:00');
  await expect(table.locator('tbody tr').locator('td')).toHaveText(['2026-11-18 11:00', '2', '1', '1', '0']);
  const cacheTable = page.getByRole('region', { name: '시간별 시간표 캐시 응답 표' });
  const cacheRows = cacheTable.locator('tbody tr');
  await expect(cacheRows.nth(3).locator('td')).toHaveText(['2026-11-18 11:00', '2', '1', '0', '1']);
  await expect(cacheRows.nth(2).locator('td')).toHaveText(['2026-11-18 12:00', '미관측', '미관측', '미관측', '미관측']);
  await expect(cacheRows.nth(1).locator('td')).toHaveText(['2026-11-18 13:00', '2', '0', '2', '0']);
  await expect(cacheRows.nth(0).locator('td')).toHaveText(['2026-11-18 14:00', '미제공', '미제공', '미제공', '미제공']);
  const routes = page.getByRole('region', { name: '경로별 통계 표' }).locator('tbody tr');
  await expect(routes.nth(0).locator('td')).toHaveText(['/api/v1/timetable', '2', '1', '1', '0', '0', '10', '2', '1', '0', '1']);
  await expect(routes.nth(1).locator('td')).toHaveText(['/api/v1/meals', '1', '0', '—', '—', '—', '5', '미제공', '미제공', '미제공', '미제공']);
  await expect(routes.nth(2).locator('td')).toHaveText(['/api/v1/schools', '1', '0', '—', '—', '—', '5', '미관측', '미관측', '미관측', '미관측']);
  await expect(routes.nth(3).locator('td')).toHaveText(['/api/v1/other', '1', '0', '—', '—', '—', '5', '1', '0', '미제공', '1']);
  const observations = page.getByRole('region', { name: '데이터 갱신 관측 표' });
  await expect(observations).toContainText('아직 관측 없음');
  await expect(observations).toContainText('실패');
  await expect(observations).toContainText('응답 수신 · 캐시 저장 불가');
  const timetableObservation = observations.locator('tbody tr').nth(1).locator('td');
  await expect(timetableObservation.nth(1)).toHaveText('캘린더 구독');
  await expect(timetableObservation.nth(4)).not.toHaveText('—');
  await expect(timetableObservation.nth(5)).not.toHaveText('—');
  await expect(timetableObservation.nth(6)).toHaveText('1,250 ms');
  await expect(timetableObservation.nth(7)).toHaveText('320 ms');
  await expect(timetableObservation.nth(8)).not.toHaveText('—');
  await expect(timetableObservation.nth(9)).toHaveText('HTTP 502 · 이전 데이터 반환');
  await expect(observations.locator('tbody tr').nth(0).locator('td').nth(9)).toHaveText('응답 처리 오류 · 응답 형식 오류 · 대체 데이터 없음');
  const oldServerObservation = observations.locator('tbody tr').nth(3).locator('td');
  await expect(oldServerObservation.nth(1)).toHaveText('—');
  await expect(oldServerObservation.nth(4)).toHaveText('—');
  await expect(oldServerObservation.nth(5)).toHaveText('—');
  await expect(oldServerObservation.nth(6)).toHaveText('—');
  await expect(oldServerObservation.nth(9)).toHaveText('—');
  const cacheChart = page.locator('#charts .admin-chart').filter({ has: page.getByRole('heading', { name: '시간별 시간표 캐시 응답', exact: true }) });
  const tooltip = cacheChart.getByRole('tooltip');
  for (const state of ['미관측', '미제공']) {
    await cacheChart.getByRole('button', { name: new RegExp(`적중 · ${state}`) }).first().focus();
    await expect(tooltip).toContainText(`적중 · ${state}`);
  }
  await expect(cacheChart).toContainText('11. 18. 11시');
  await page.getByRole('button', { name: '잠금' }).click();
  await expect(page.locator('#hourly tr')).toHaveCount(0);
  await expect(page.locator('#cache-hourly tr')).toHaveCount(0);
  await expect(page.locator('#refresh-observations tr')).toHaveCount(0);
  await expect(page.getByLabel('관리자 토큰')).toHaveValue('');
  delete summary.apiHourly;
  delete summary.cacheHourly;
  delete summary.refreshObservations;
  await page.getByLabel('관리자 토큰').fill('test-token');
  await page.getByRole('button', { name: '조회 / 새로고침' }).click();
  await expect(page.locator('#hourly-state')).toHaveText('현재 서버에서는 시간대별 통계를 제공하지 않습니다.');
  await expect(page.locator('#cache-hourly-state')).toHaveText('현재 서버에서는 선택 기간별 시간대 캐시 지표를 제공하지 않습니다.');
  await expect(page.locator('#refresh-state')).toHaveText('현재 서버에서는 갱신 관측을 제공하지 않습니다.');
  await expect(table).toBeHidden();
  summary.apiHourly = [];
  await page.getByRole('button', { name: '조회 / 새로고침' }).click();
  await expect(page.locator('#hourly-state')).toHaveText('최근 24시간에 기록된 API 요청이 없습니다.');
  await page.getByLabel('조회 기간').selectOption('7');
  await page.getByRole('button', { name: '조회 / 새로고침' }).click();
  await expect(cards.filter({ hasText: '캐시 관측 응답' })).toContainText('3');
  await expect(cards.filter({ hasText: '캐시 미스' })).toContainText('3');
  await expect(page.locator('#cache-hourly tr').first().locator('td')).toHaveText(['2026-11-18 11:00', '3', '0', '3', '0']);
  await expect(observations.locator('tbody tr').nth(1).locator('td').nth(9)).toHaveText('시간 초과');
});
