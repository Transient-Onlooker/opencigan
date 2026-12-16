import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('weekly meals summarize date links and keep empty dates distinct from filtered menus on mobile', async ({ page }) => {
  const school = { id: '2:Meal Week Test School', name: 'Meal Week Test School', region: 'Test' };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-11-25T02:00:00Z'));
  await page.addInitScript((value) => {
    localStorage.setItem('opensigan-school', JSON.stringify(value));
    localStorage.setItem('opensigan-neis:' + value.id, JSON.stringify({ ...value, id: 'A00:0000001', confirmed: true }));
    localStorage.setItem('opensigan-locale', 'en');
  }, school);
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/meals') return route.fulfill({ json: {
      meals: [
        { date: '2026-12-01', type: '중식', dishes: ['Rice', 'Soup'] },
        { date: '2026-12-03', type: '중식', dishes: ['Noodles'] },
      ], stale: false,
    } });
    if (url.pathname === '/api/v1/timetable') return route.fulfill({ json: {
      schoolId: school.id, weekStart: url.searchParams.get('week'), fetchedAt: '2026-11-25T01:00:00Z', stale: false, records: [],
    } });
    return route.fulfill({ json: { schools: [], meals: [], changes: [], stale: false } });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  const panel = page.locator('#meals-panel');
  await panel.locator('input[type="date"]').fill('2026-12-01');
  await panel.locator('input[type="date"]').blur();
  await panel.getByRole('button', { name: 'Weekly', exact: true }).click();

  await expect(panel.locator('.eyebrow')).toHaveText('Weekly meals');
  await expect(panel.locator('.meal-range-note')).toHaveCount(0);
  const emptyDay = panel.locator('.meal-day[aria-label="2026-12-02 meals"]');
  await expect(emptyDay).toHaveClass(/empty-day/);
  await expect(emptyDay.getByRole('button', { name: 'Timetable for this date' })).toBeVisible();
  await expect(emptyDay.getByText('No meals', { exact: true })).toBeVisible();

  await panel.getByRole('searchbox', { name: 'Search menu' }).fill('no matching dish');
  const recordedDay = panel.locator('.meal-day[aria-label="2026-12-01 meals"]');
  await expect(recordedDay).not.toHaveClass(/empty-day/);
  await expect(recordedDay.getByText('No menu items match your search and filters.')).toBeVisible();
  await panel.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(panel.locator('.meal-day')).toHaveCount(7);
  await expect(panel.getByRole('button', { name: 'Timetable for this date' })).toHaveCount(0);
  await expect(panel.locator('.meal-range-note')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
