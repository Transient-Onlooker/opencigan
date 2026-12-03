import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('language selection persists without changing school data', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  await page.addInitScript((savedSchool) => {
    localStorage.setItem('opensigan-school', JSON.stringify(savedSchool));
    localStorage.setItem('opensigan-grade', '1');
    localStorage.setItem('opensigan-class', '1');
  }, school);
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/schools') return route.fulfill({ json: { schools: [school], stale: false } });
    if (url.pathname === '/api/v1/timetable') return route.fulfill({ json: {
      schoolId: school.id, weekStart: '2026-11-09', fetchedAt: '2026-11-09T01:00:00Z', sourceUpdatedAt: null, stale: false,
      records: [{ grade: 1, class: 1, date: '2026-11-09', period: 1, subject: '수학', teacher: null, isChanged: false }],
    } });
    return route.fulfill({ json: { schools: [], meals: [], stale: false } });
  });
  await page.goto('/');
  await page.getByLabel('Language / 언어').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: '봄빛고등학교' })).toBeVisible();
  await expect(page.getByText('수학', { exact: true }).first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save or share image' }).click();
  expect((await download).suggestedFilename()).toMatch(/봄빛고등학교_Grade1_Class1.*\.png$/);
  const dateHelp = page.getByRole('button', { name: 'Empty period help' });
  await expect(dateHelp).toBeVisible();
  await dateHelp.press('Enter');
  await expect(dateHelp).toHaveAttribute('aria-expanded', 'true');
  await dateHelp.press('Escape');
  await expect(dateHelp).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('navigation', { name: 'Calendar menu' }).getByRole('button', { name: 'Meals' }).click();
  await expect(page.getByRole('heading', { name: 'School meals' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Calendar menu' }).getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByText('School period times', { exact: true }).click();
  await page.getByRole('button', { name: 'Reset times' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Period times have been reset.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Language / 언어')).toHaveValue('en');
  await expect(page.getByRole('navigation', { name: 'Calendar menu' })).toBeVisible();
  await page.getByLabel('Language / 언어').selectOption('ko');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByRole('navigation', { name: '캘린더 메뉴' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '봄빛고등학교' })).toBeVisible();
});
