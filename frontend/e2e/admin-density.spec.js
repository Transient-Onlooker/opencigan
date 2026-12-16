import { test, expect } from '@playwright/test';

test('analytics tables show bounded pages in newest-first order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const daily = Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, visitors: 1, sessions: 1, page_views: 1, api_requests: 1 }));
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: {
    visitors: 1, sessions: 1, pageViews: 30, apiRequests: 30, apiErrorRate: 0, apiAverageMs: 1,
    droppedApiEvents: 0, daily, routes: [{ route: '/api/v1/a-very-long-route-name', requests: 30, errors: 2 }],
  } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  const chart = page.locator('#admin-content .admin-chart__svg--time').first();
  await expect(chart).toBeVisible();
  await expect.poll(async () => (await chart.boundingBox())?.height ?? Infinity).toBeLessThanOrEqual(320);
  expect(await page.locator('#admin-content .admin-charts').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBeGreaterThanOrEqual(2);
  const chartNavigation = page.getByRole('navigation', { name: '일별 이용 기간 선택' });
  await expect(chartNavigation).toContainText(/\d+–30 \/ 30/);
  await chartNavigation.getByRole('button', { name: '이전 기간' }).click();
  await expect(page.getByRole('navigation', { name: '일별 이용 기간 선택' })).toContainText(/1–\d+ \/ 30/);
  await expect(page.getByRole('navigation', { name: '일별 이용 기간 선택' }).getByRole('button', { name: '다음 기간' })).toBeFocused();
  await page.setViewportSize({ width: 320, height: 720 });
  const mobileChart = page.locator('#admin-content .admin-chart').first();
  await mobileChart.focus();
  await expect(mobileChart).toBeFocused();
  await expect.poll(() => mobileChart.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const mobileSvg = mobileChart.locator('svg');
  await expect.poll(() => mobileSvg.evaluate(el => Math.abs(el.getBoundingClientRect().width - Number(el.getAttribute('viewBox').split(' ')[2])))).toBeLessThan(2);
  const labelOverlap = await mobileSvg.locator('.admin-chart__label').evaluateAll(labels => labels.some((label, index) => {
    if (!index) return false;
    return labels[index - 1].getBoundingClientRect().right > label.getBoundingClientRect().left;
  }));
  expect(labelOverlap).toBe(false);
  const routeChart = page.locator('#admin-content .admin-chart').filter({ hasText: 'API 경로별 이용' });
  expect(await routeChart.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => mobileSvg.evaluate(el => Math.abs(el.getBoundingClientRect().width - Number(el.getAttribute('viewBox').split(' ')[2])))).toBeLessThan(2);
  await expect.poll(() => mobileChart.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await mobileChart.locator('svg [tabindex="0"]').first().focus();
  await expect(mobileChart.locator('[role="tooltip"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(mobileChart.locator('[role="tooltip"]')).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  const body = page.locator('#admin-content #daily');
  await expect(body.locator('tr')).toHaveCount(20);
  await expect(body.locator('tr').first()).toContainText('2026-11-30');
  const navigation = page.getByRole('navigation', { name: '일별 통계 페이지 탐색' });
  await navigation.getByRole('button', { name: '다음' }).click();
  await expect(navigation.getByRole('button', { name: '이전' })).toBeFocused();
  await expect(body.locator('tr')).toHaveCount(10);
  await expect(body.locator('tr').last()).toContainText('2026-11-01');
  await navigation.getByRole('button', { name: '이전' }).click();
  await expect(body.locator('tr')).toHaveCount(20);
  await page.getByRole('button', { name: '잠금', exact: true }).click();
  await expect(page.locator('#admin-content')).toBeEmpty();
});

test('school usage keeps ranking while limiting visible rows', async ({ page }) => {
  await page.route('**/api/v1/admin/analytics?**', route => route.fulfill({ json: { daily: [], routes: [] } }));
  await page.route('**/api/v1/admin/school-usage?**', route => route.fulfill({ json: {
    start_day: '2026-11-01', end_day: '2026-11-07', has_more: false,
    items: Array.from({ length: 30 }, (_, i) => ({ datatype: 'timetable', school_id: `${i + 1}:학교`, school_name: `학교 ${i + 1}`, requests: 30 - i })),
  } }));
  await page.goto('/admin/');
  await page.locator('#admin-token').fill('example-token');
  await page.getByRole('button', { name: '잠금 해제' }).click();
  await page.getByRole('button', { name: '학교별 조회' }).click();
  const rows = page.locator('#admin-content tbody tr');
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText('학교 1');
  await page.getByRole('navigation', { name: '학교별 조회 페이지 탐색' }).getByRole('button', { name: '다음' }).click();
  await expect(page.getByRole('navigation', { name: '학교별 조회 페이지 탐색' }).getByRole('button', { name: '이전' })).toBeFocused();
  await expect(rows).toHaveCount(10);
  await expect(rows.last()).toContainText('학교 30');
});
