import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('weekend rollover offers the actual next week without relabelling it', async ({ page }) => {
  const school = { id: '1:Example', name: 'Example', region: '서울' };
  await page.clock.setFixedTime(new Date('2026-12-13T02:00:00Z'));
  await page.addInitScript(s => localStorage.setItem('opensigan-school', JSON.stringify(s)), school);
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/v1/timetable') return route.fulfill({ json: { schools: [], meals: [], changes: [] } });
    const week = url.searchParams.get('week');
    if (week === '2026-12-07') return route.fulfill({ status: 404, json: { code: 'week_unavailable' } });
    return route.fulfill({ json: { schoolId: school.id, weekStart: week, fetchedAt: '2026-12-13T02:00:00Z', stale: false,
      records: [{ grade: 1, class: 1, date: week, period: 1, subject: '다음주수학', teacher: '', isChanged: false }] } });
  });
  await page.goto('/');
  const panel = page.locator('#timetable-panel');
  await panel.getByRole('button', { name: '다음 주 보기' }).click();
  await expect(panel.locator('.calendar-date')).toContainText('12.14');
  await expect(panel.getByText('다음주수학')).toBeVisible();
});

test('an open timetable fetches the new week at Monday midnight in Korea', async ({ page }) => {
  const school = { id: '1:Example', name: 'Example', region: '서울' };
  const previous = '2026-12-07', current = '2026-12-14';
  const requested = [];
  await page.clock.setFixedTime(new Date('2026-12-13T14:59:00Z'));
  await page.addInitScript(s => localStorage.setItem('opensigan-school', JSON.stringify(s)), school);
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/v1/timetable') return route.fulfill({ json: { schools: [], meals: [], changes: [] } });
    const week = url.searchParams.get('week');
    requested.push(week);
    return route.fulfill({ json: {
      schoolId: school.id, weekStart: week, sourceWeekVerified: true, fetchedAt: '2026-12-13T14:59:00Z', stale: false,
      records: [{ grade: 1, class: 1, date: week, period: 1, subject: week === previous ? '이전 주 수학' : '새 주 과학', teacher: '', isChanged: false }],
    } });
  });
  await page.goto('/');
  const panel = page.locator('#timetable-panel');
  await expect(panel.getByText('이전 주 수학')).toBeVisible();
  await page.clock.setFixedTime(new Date('2026-12-13T15:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(panel.locator('.calendar-date')).toContainText('12.14');
  await expect(panel.getByText('새 주 과학')).toBeVisible();
  await expect(panel.getByText('이전 주 수학')).toHaveCount(0);
  expect(requested).toEqual([previous, current]);
});
