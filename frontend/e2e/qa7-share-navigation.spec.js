import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const school = { id: '2:Example High School', name: 'Example High School', region: 'Seoul' };
const week = '2026-11-09';
const timetable = {
  schoolId: school.id,
  weekStart: week,
  fetchedAt: '2026-11-09T01:00:00Z',
  sourceUpdatedAt: null,
  stale: false,
  records: [1, 2].map((classroom) => ({
    grade: 1,
    class: classroom,
    date: week,
    period: 1,
    subject: `Subject ${classroom}`,
    teacher: null,
    isChanged: false,
  })),
};

function sharedHash({ compact = true, classroom = 2, schoolId = school.id } = {}) {
  const values = { school: schoolId, grade: '1', class: String(classroom) };
  if (!compact) {
    values.name = school.name;
    values.region = school.region;
  }
  return '#' + new URLSearchParams(values);
}

async function mockApi(page, schoolResults = [school]) {
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/schools') {
      return route.fulfill({ json: { schools: schoolResults, stale: false } });
    }
    if (url.pathname === '/api/v1/timetable') {
      return route.fulfill({ json: { ...timetable, schoolId: url.searchParams.get('school') } });
    }
    if (url.pathname === '/api/v1/neis/schools') {
      return route.fulfill({ json: { schools: [], stale: false } });
    }
    if (url.pathname === '/api/v1/meals') {
      return route.fulfill({ json: { meals: [], stale: false } });
    }
    return route.fulfill({ json: { schools: [], changes: [], stale: false } });
  });
}

async function saveCurrentSelection(page) {
  await page.addInitScript((saved) => {
    localStorage.setItem('opensigan-school', JSON.stringify(saved));
    localStorage.setItem('opensigan-grade', '1');
    localStorage.setItem('opensigan-class', '1');
  }, school);
}

for (const compact of [true, false]) {
  test(`hashchange restores a ${compact ? 'short' : 'legacy'} shared class link`, async ({ page }) => {
    await mockApi(page);
    await saveCurrentSelection(page);
    await page.goto('/');
    await expect(page.locator('#timetable-panel').getByRole('table')).toContainText('Subject 1');

    await page.evaluate((hash) => { window.location.hash = hash; }, sharedHash({ compact }));

    await expect(page.locator('.quick-class select').nth(1)).toHaveValue('2');
    await expect(page.locator('#timetable-panel').getByRole('table')).toContainText('Subject 2');
    expect(await page.evaluate(() => localStorage.getItem('opensigan-class'))).toBe('2');
  });
}

test('back and forward restore the history selection without duplicate entries or a hashchange override', async ({ page }) => {
  await mockApi(page);
  await saveCurrentSelection(page);
  await page.goto('/');
  await expect(page.locator('#timetable-panel').getByRole('table')).toContainText('Subject 1');
  const initialLength = await page.evaluate(() => history.length);

  await page.evaluate((hash) => { window.location.hash = hash; }, sharedHash());

  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('2');
  await expect.poll(() => page.evaluate(() => history.state?.opensigan?.classroom)).toBe(2);
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 1);

  await page.goBack();
  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('1');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('');
  await expect.poll(() => page.evaluate(() => history.state?.opensigan?.classroom)).toBe(1);
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 1);

  await page.goForward();
  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('2');
  await expect.poll(() => page.evaluate(() => new URLSearchParams(window.location.hash.slice(1)).get('class'))).toBe('2');
  await expect.poll(() => page.evaluate(() => history.state?.opensigan?.classroom)).toBe(2);
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 1);
});

test('hashchange keeps the current selection when the short link school ID is unverified', async ({ page }) => {
  const sameNameDifferentSchool = { ...school, id: '9:Example High School' };
  await mockApi(page, [sameNameDifferentSchool]);
  await saveCurrentSelection(page);
  await page.goto('/');
  await expect(page.locator('#timetable-panel').getByRole('table')).toContainText('Subject 1');

  await page.evaluate((hash) => { window.location.hash = hash; }, sharedHash({ schoolId: '8:Example High School' }));

  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('1');
  expect(await page.evaluate(() => [
    localStorage.getItem('opensigan-school'),
    localStorage.getItem('opensigan-class'),
  ])).toEqual([JSON.stringify(school), '1']);
});

test('browser back and forward preserve class navigation after a hash link', async ({ page }) => {
  await mockApi(page);
  await saveCurrentSelection(page);
  await page.goto('/');
  await expect(page.locator('#timetable-panel').getByRole('table')).toContainText('Subject 1');
  await page.evaluate((hash) => { window.location.hash = hash; }, sharedHash());
  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('2');
  await page.goBack();
  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('1');
  await page.goForward();
  await expect(page.locator('.quick-class select').nth(1)).toHaveValue('2');
});

test('failed hashchange without a saved school asks the user to select one without saving the unverified link', async ({ page }) => {
  await mockApi(page, [{ ...school, id: '9:Example High School' }]);
  await page.goto('/');

  await page.evaluate((hash) => { window.location.hash = hash; }, sharedHash());

  await expect(page.getByRole('status').filter({ hasText: '학교와 학급을 직접 선택해 주세요' })).toBeVisible();
  expect(await page.evaluate(() => [
    localStorage.getItem('opensigan-school'),
    localStorage.getItem('opensigan-grade'),
    localStorage.getItem('opensigan-class'),
  ])).toEqual([null, null, null]);
});

for (const failure of ['network', 'stale', 'missing']) {
  test(`fresh profile keeps compact link unverified and explains ${failure} lookup`, async ({ page }) => {
    await mockApi(page);
    await page.route('**/api/v1/schools?*', route => {
      if (failure === 'network') return route.fulfill({ status: 503, json: { error: 'unavailable' } });
      return route.fulfill({ json: { schools: failure === 'stale' ? [school] : [], stale: failure === 'stale' } });
    });
    await page.goto('/' + sharedHash());
    await expect(page.getByRole('status').filter({ hasText: '학교와 학급을 직접 선택해 주세요' })).toBeVisible();
    expect(await page.evaluate(() => [
      localStorage.getItem('opensigan-school'), localStorage.getItem('opensigan-grade'), localStorage.getItem('opensigan-class'),
    ])).toEqual([null, null, null]);
  });
}
