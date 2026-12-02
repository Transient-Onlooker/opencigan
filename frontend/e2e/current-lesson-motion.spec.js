import { expect, test } from '@playwright/test';

// These tests own the API responses; a worker controlling the reloaded page can bypass route mocks.
test.use({ serviceWorkers: 'block' });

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
  const weekLabel = page.locator('#timetable-panel .calendar-date strong');
  const originalWeek = await weekLabel.textContent();
  await page.getByRole('button', { name: '다음 주', exact: true }).click();
  await expect(weekLabel).not.toHaveText(originalWeek);
  await expect(weekLabel).toHaveCSS('animation-name', 'status-reveal');
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(weekLabel).toHaveText(originalWeek);
  await page.locator('#timetable-panel').getByRole('button', { name: '오늘', exact: true }).click();
  const lesson = page.locator('.lesson-list .active-lesson');
  await expect(lesson).toHaveCount(1);
  await expect(page.locator('.timetable-content .lesson-list')).toHaveCSS('animation-name', 'status-reveal');
  await expect(lesson).toHaveCSS('animation-name', 'current-lesson-emphasis');
  await page.evaluate(() => { localStorage.setItem('opensigan-animations', 'off'); });
  await page.reload();
  await expect(weekLabel).toHaveCSS('animation-name', 'none');
  await page.locator('#timetable-panel').getByRole('button', { name: '오늘', exact: true }).click();
  await expect(lesson).toHaveCount(1);
  await expect(lesson).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.timetable-content .lesson-list')).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => { localStorage.setItem('opensigan-animations', 'on'); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.locator('#timetable-panel').getByRole('button', { name: '오늘', exact: true }).click();
  await expect(lesson).toHaveCount(1);
  expect(parseFloat(await lesson.evaluate((node) => getComputedStyle(node).animationDuration))).toBeLessThanOrEqual(0.00001);
});

test('calendar controls and settings details honor motion preferences', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const menu = page.locator('.calendar-menu');
  const settings = menu.getByRole('button', { name: '설정', exact: true });
  await settings.click();
  await expect(settings).toHaveAttribute('aria-pressed', 'true');
  await expect(settings).toHaveCSS('transition-property', 'border-color');
  const detail = page.locator('#settings-panel details').filter({ hasText: '일반 설정' });
  await detail.locator('summary').click();
  const contents = detail.locator(':scope > .display-settings-grid');
  await expect(contents).toHaveCSS('animation-name', 'detail-reveal');
  await page.getByLabel('애니메이션 사용').uncheck();
  await expect(contents).toHaveCSS('animation-name', 'none');
  await page.getByLabel('애니메이션 사용').check();
  const summary = detail.locator('summary');
  expect(await summary.evaluate((node) => getComputedStyle(node, '::after').transitionProperty)).toBe('transform');
  await summary.focus();
  await summary.press('Enter');
  await expect(contents).toBeHidden();
  await expect(summary).toBeFocused();
  await summary.press('Enter');
  await expect(contents).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(parseFloat(await contents.evaluate((node) => getComputedStyle(node).animationDuration))).toBeLessThanOrEqual(0.00001);
  await expect(settings).toHaveCSS('transition-property', 'none');
  expect(await summary.evaluate((node) => getComputedStyle(node, '::after').transitionProperty)).toBe('none');
});

test('timetable errors respect motion preferences without hiding the alert', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript((value) => localStorage.setItem('opensigan-school', JSON.stringify(value)), school);
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/timetable') return route.fulfill({ status: 503, json: { error: 'upstream_unavailable' } });
    return route.fulfill({ json: { schools: [], meals: [], changes: [], stale: false } });
  });
  await page.goto('/');
  const notice = page.locator('#timetable-panel .notice[role="alert"]');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCSS('animation-name', 'status-reveal');
  await page.evaluate(() => localStorage.setItem('opensigan-animations', 'off'));
  await page.reload();
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => localStorage.setItem('opensigan-animations', 'on'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(notice).toBeVisible();
  expect(parseFloat(await notice.evaluate((node) => getComputedStyle(node).animationDuration))).toBeLessThanOrEqual(0.00001);
});
