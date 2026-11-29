import { expect, test } from '@playwright/test';

test('current lesson motion respects app and system preferences', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.setFixedTime(new Date('2026-11-09T00:00:00Z'));
  await page.addInitScript((s) => {
    localStorage.setItem('opensigan-school', JSON.stringify(s));
    localStorage.setItem('opensigan-lesson-times:' + s.id, JSON.stringify({ '1': { start: '08:30', end: '09:20' } }));
  }, school);
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/timetable') return route.fulfill({ json: {
      schoolId: school.id, weekStart: url.searchParams.get('week'), fetchedAt: '2026-11-09T00:00:00Z', stale: false,
      records: [{ grade: 1, class: 1, date: '2026-11-09', period: 1, subject: '수학', teacher: '김교사', isChanged: false }],
    } });
    return route.fulfill({ json: { schools: [], meals: [], changes: [], stale: false } });
  });
  await page.goto('/');
  await page.locator('#timetable-panel').getByRole('button', { name: '오늘', exact: true }).click();
  const lesson = page.locator('.lesson-list .active-lesson');
  await expect(lesson).toHaveCount(1);
  await expect(lesson).toHaveCSS('animation-name', 'current-lesson-emphasis');
  await page.evaluate(() => { localStorage.setItem('opensigan-animations', 'off'); });
  await page.reload();
  await page.locator('#timetable-panel').getByRole('button', { name: '오늘', exact: true }).click();
  await expect(lesson).toHaveCount(1);
  await expect(lesson).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => { localStorage.setItem('opensigan-animations', 'on'); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.locator('#timetable-panel').getByRole('button', { name: '오늘', exact: true }).click();
  await expect(lesson).toHaveCount(1);
  expect(parseFloat(await lesson.evaluate((node) => getComputedStyle(node).animationDuration))).toBeLessThanOrEqual(0.00001);
});
