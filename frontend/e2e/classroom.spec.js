import { expect, test } from '@playwright/test';

test.describe('classroom navigation', () => {
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }));
});
test('timed subscription includes saved weekday times only after consent', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.addInitScript((value) => {
    localStorage.setItem('opensigan-school', JSON.stringify(value));
    localStorage.setItem('opensigan-lesson-times:' + value.id, JSON.stringify({ 1: { start: '09:00', end: '09:50' } }));
    localStorage.setItem('opensigan-weekday-lesson-times:' + value.id, JSON.stringify({ 2: { 1: { start: '10:00', end: '10:50' } } }));
  }, school);
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/timetable') return route.fulfill({ json: {
      schoolId: school.id, weekStart: '2026-11-09', fetchedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false,
      records: [{ grade: 1, class: 1, date: '2026-11-09', period: 1, subject: '수학', teacher: null, isChanged: false }],
    } });
    return route.fulfill({ json: { schools: [], meals: [], stale: false } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '캘린더 구독 링크' }).click();
  await page.getByRole('combobox', { name: /일정 표시 방식/ }).selectOption('timed');
  await expect(page.getByLabel(/시간표 구독 URL/)).toHaveCount(0);
  await page.getByRole('checkbox', { name: /교시 시각을 구독 URL에 포함/ }).check();
  const url = new URL(await page.getByLabel(/시간표 구독 URL/).inputValue());
  expect(url.searchParams.get('times')).toBe('1:0900-0950');
  expect(url.searchParams.get('weekday_times')).toBe('2.1:1000-1050');
});
test('image action offers download after cancelling share', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.addInitScript((value) => localStorage.setItem('opensigan-school', JSON.stringify(value)), school);
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/timetable') return route.fulfill({ json: {
      schoolId: school.id, weekStart: '2026-11-09', fetchedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false,
      records: [{ grade: 1, class: 1, date: '2026-11-09', period: 1, subject: '수학', teacher: '김교사', isChanged: false }],
    } });
    return route.fulfill({ json: { schools: [], meals: [], stale: false } });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');
  const panel = page.locator('#timetable-panel');
  const action = panel.getByRole('button', { name: '이미지 저장·공유' });
  await expect(action).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('cancelled', 'AbortError'); } });
  });
  await action.click();
  await expect(panel.getByRole('status').filter({ hasText: '공유를 취소했어요.' })).toBeVisible();
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'PNG로 저장' }).click();
  expect((await download).suggestedFilename()).toMatch(/1학년1반.*\.png$/);
  await expect(panel.getByRole('button', { name: 'PNG로 저장' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
test('switching classes updates lessons, PNG and both links', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/schools') return route.fulfill({ json: { schools: [school], stale: false } });
    if (url.pathname === '/api/v1/timetable') {
      const week = url.searchParams.get('week');
      return route.fulfill({ json: {
        schoolId: school.id, weekStart: week, fetchedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false,
        records: ['샘플 수학', '샘플 과학'].map((subject, i) => ({
          grade: 1, class: i + 1, date: week, period: 1, subject, teacher: null, isChanged: false,
        })),
      } });
    }
    if (url.pathname === '/api/v1/timetable/history') {
      return route.fulfill({ json: { changes: [1, 2].map((room) => ({
        grade: 1, class: room, date: '2026-11-09', period: 1, type: 'changed',
        observedAt: '2026-11-09T01:00:00Z', before: { subject: `이전 과목 ${room}`, teacher: '이전 교사' },
        after: { subject: `변경 과목 ${room}`, teacher: null },
      })), nextCursor: null } });
    }
    return route.fulfill({ json: { schools: [], meals: [], stale: false } });
  });
  await page.goto('/');
  await page.getByRole('combobox', { name: '학교 찾기' }).fill('봄빛');
  await page.getByRole('option', { name: /봄빛고등학교/ }).click();
  await expect(page.getByRole('combobox', { name: '학교 찾기' })).toHaveCount(0);
  const panel = page.locator('#timetable-panel');
  const weekTable = panel.getByRole('table');
  await expect(panel.getByRole('button', { name: '이번 주', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(weekTable.getByText('샘플 수학', { exact: true })).toBeVisible();
  await expect(weekTable.locator('th[aria-current="date"]')).toContainText('오늘');
  await expect(weekTable.locator('td.today-column')).toContainText('샘플 수학');
  const rowHeight = await weekTable.locator('tbody tr').first().evaluate((row) => row.getBoundingClientRect().height);
  expect(rowHeight).toBeLessThan(60);
  const collection = await panel.locator('.last-fetched').boundingBox();
  const refresh = await panel.getByRole('button', { name: /시간표 새로고침/ }).boundingBox();
  expect(collection.y + collection.height).toBeLessThanOrEqual(refresh.y);
  await panel.getByRole('button', { name: /시간표 새로고침/ }).click();
  await expect(panel.locator('.refresh-feedback')).toContainText('마지막 확인');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible();
  await expect(page.getByText('급식 설정', { exact: true })).toBeVisible();
  await expect(panel).toBeHidden();
  await page.getByText('시간표 표시 설정', { exact: true }).click();
  await page.getByRole('checkbox', { name: '1학년 1반만 따로 설정' }).check();
  await page.getByRole('checkbox', { name: '주간 시간표 머리글에 날짜 표시' }).uncheck();
  await page.getByRole('navigation', { name: '캘린더 메뉴' }).getByRole('button', { name: '시간표', exact: true }).click();
  await expect(weekTable.locator('thead small.sr-only')).toHaveCount(5);
  const classes = panel.locator('.quick-class select').nth(1);
  await classes.selectOption('2');
  await expect(weekTable.locator('thead small.sr-only')).toHaveCount(0);
  await expect(weekTable.getByText('샘플 과학', { exact: true })).toBeVisible();
  await expect(weekTable.getByText('샘플 수학', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: '시간표 변경 이력 보기' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: '시간표 변경 이력' })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: '이미지 저장·공유' }).click();
  const png = await download;
  expect(png.suggestedFilename()).toMatch(/봄빛고등학교.*1학년2반.*\.png$/);
  const { readFile } = await import('node:fs/promises');
  const pngBytes = await readFile(await png.path());
  const imageSize = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  }, pngBytes.toString('base64'));
  expect(imageSize.width).toBeGreaterThan(600);
  expect(imageSize.height).toBeGreaterThan(300);
  const pdfDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF 저장' }).click();
  const pdf = await pdfDownload;
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  const pdfBytes = await readFile(await pdf.path());
  expect(pdfBytes.subarray(0, 5).toString()).toBe('%PDF-');
  const { PDFDocument } = await import('pdf-lib');
  const document = await PDFDocument.load(pdfBytes);
  expect(document.getPageCount()).toBe(1);
  expect(document.getPage(0).getWidth()).toBeGreaterThan(document.getPage(0).getHeight());

  await page.getByRole('button', { name: '캘린더 구독 링크' }).click();
  const subscription = page.getByLabel(/시간표 구독 URL/);
  await expect(subscription).toHaveValue(/class=2&weeks=2&mode=summary$/);
  const preview = page.locator('#subscription-example');
  await expect(preview).toContainText('종일 일정 하나');
  await expect(preview).toContainText('캘린더 표시 예시');
  await page.getByRole('combobox', { name: /일정 표시 방식/ }).selectOption('periods');
  await expect(preview).toContainText('수업마다 시간 없는 종일 일정');
  await expect(subscription).toHaveValue(/class=2&weeks=2$/);
  await page.getByRole('combobox', { name: /일정 표시 방식/ }).selectOption('timed');
  await expect(preview).toContainText('시각 미설정');
  await expect(page.getByText(/입력하지 않은 교시는 ‘교시 시각 미설정’/)).toBeVisible();
  await expect(subscription).toHaveCount(0);
  await page.getByRole('combobox', { name: /일정 표시 방식/ }).selectOption('periods');
  await classes.selectOption('1');
  await expect(subscription).toHaveCount(0);
  await expect(classes).toHaveValue('1');
  await classes.selectOption('2');
  await expect(page.getByRole('button', { name: '학급 링크 복사' }).locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await page.getByRole('button', { name: '학급 링크 복사' }).click();
  await expect(page.getByRole('button', { name: '학급 링크 닫기' }).locator('svg[aria-hidden="true"]')).toHaveCount(1);
  const shared = await page.getByLabel('공유 링크', { exact: true }).inputValue();
  await page.goto(shared);
  await page.reload();
  await panel.getByRole('button', { name: '이번 주', exact: true }).click();
  await expect(weekTable.getByText('샘플 과학', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '캘린더 구독 링크' }).click();
  const target = new URL(await subscription.inputValue());
  expect(target.searchParams.get('school')).toBe(school.id);
  expect(target.searchParams.get('grade')).toBe('1');
  expect(target.searchParams.get('class')).toBe('2');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

test('week navigation hides unverified actions and keeps the last row and search result above the mobile menu', async ({ page }) => {
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  const week = '2026-11-09';
  let release;
  const nextWeek = new Promise((resolve) => { release = resolve; });
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.addInitScript((value) => localStorage.setItem('opensigan-school', JSON.stringify(value)), school);
  await page.route('**/api/v1/timetable?*', async (route) => {
    const weekStart = new URL(route.request().url()).searchParams.get('week');
    if (weekStart !== week) await nextWeek;
    await route.fulfill({ json: { schoolId: school.id, weekStart, fetchedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false,
      records: [{ grade: 1, class: 1, date: weekStart, period: 7, subject: '마지막 수학', teacher: null, isChanged: false }] } });
  });
  await page.route('**/api/v1/neis/schools?*', (route) => route.fulfill({ json: { schools: [] } }));
  await page.route('**/api/v1/analytics/pageview', (route) => route.fulfill({ status: 202 }));
  await page.goto('/');
  const panel = page.locator('#timetable-panel');
  const share = page.getByRole('button', { name: '학급 링크 복사' });
  const subscribe = page.getByRole('button', { name: '캘린더 구독 링크' });
  const png = panel.getByRole('button', { name: '이미지 저장·공유' });
  await expect(panel.getByText(/수업 기록이 없는 평일: 화요일, 수요일, 목요일, 금요일/)).toBeVisible();
  await subscribe.click();
  await panel.getByRole('button', { name: '다음 주', exact: true }).click();
  await expect(share).toBeDisabled();
  await expect(subscribe).toBeDisabled();
  await expect(png).toHaveCount(0);
  await expect(page.getByLabel(/시간표 구독 URL/)).toHaveCount(0);
  release();
  await expect(share).toBeEnabled();
  await expect(png).toBeVisible();

  const menu = page.getByRole('navigation', { name: '캘린더 메뉴', includeHidden: true });
  const lastRow = panel.getByRole('table').locator('tbody tr').last();
  await expect(panel.getByText('이 반의 수업 찾기', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '학교/학년 변경', exact: true }).click();
  const input = page.getByRole('combobox', { name: '학교 찾기' });
  for (const viewport of [{ width: 320, height: 600 }, { width: 667, height: 320 }]) {
    await page.setViewportSize(viewport);
    await input.focus();
    await expect(menu).toBeHidden();
    await input.press('Tab');
    await expect(menu).toBeVisible();
    await lastRow.evaluate((element) => element.scrollIntoView({ block: 'end', behavior: 'instant' }));
    const box = await lastRow.boundingBox();
    const nav = await menu.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }
  const classroom = page.getByLabel('반', { exact: true });
  await classroom.focus();
  await expect(menu).toBeHidden();
  await classroom.press('Tab');
  await expect(menu.getByRole('button', { name: '시간표', exact: true })).toBeFocused();
  await menu.getByRole('button', { name: '설정', exact: true }).click();
  const settingsSearch = page.getByRole('searchbox', { name: '설정 검색' });
  await settingsSearch.focus();
  await expect(menu).toBeHidden();
  await settingsSearch.press('Shift+Tab');
  await expect(menu.getByRole('button', { name: '설정', exact: true })).toBeFocused();
});

test('a late response from a previous school cannot change the active class or links', async ({ page }) => {
  const first = { id: '1:첫학교', name: '첫학교', region: '서울' };
  const second = { id: '2:둘째학교', name: '둘째학교', region: '서울' };
  const weekStart = '2026-11-09';
  let release;
  const firstResponse = new Promise((resolve) => { release = resolve; });
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/schools') return route.fulfill({ json: { schools: [first, second] } });
    if (url.pathname !== '/api/v1/timetable') return route.fulfill({ json: { schools: [] } });
    const schoolId = url.searchParams.get('school');
    if (schoolId === first.id) await firstResponse;
    const room = schoolId === first.id ? 1 : 2;
    await route.fulfill({ json: { schoolId, weekStart, fetchedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false,
      records: [{ grade: 1, class: room, date: weekStart, period: 1, subject: `학교 과목 ${room}`, teacher: null, isChanged: false }] } });
  });
  await page.goto('/');
  await page.getByRole('combobox', { name: '학교 찾기' }).fill(first.name);
  const firstRequest = page.waitForRequest((request) => new URL(request.url()).searchParams.get('school') === first.id);
  await page.getByRole('option', { name: /첫학교/ }).click();
  await firstRequest;
  const subscribe = page.getByRole('button', { name: '캘린더 구독 링크' });
  await expect(subscribe).toBeDisabled();
  await page.getByRole('button', { name: '학교/학년 변경', exact: true }).click();
  await page.getByRole('combobox', { name: '학교 찾기' }).fill(second.name);
  await page.getByRole('option', { name: /둘째학교/ }).click();
  const table = page.locator('#timetable-panel').getByRole('table');
  await expect(table).toContainText('학교 과목 2');
  release();
  await subscribe.click();
  const url = new URL(await page.getByLabel(/시간표 구독 URL/).inputValue());
  expect(url.searchParams.get('school')).toBe(second.id);
  expect(url.searchParams.get('class')).toBe('2');
  await expect(table).not.toContainText('학교 과목 1');
});
});

test('the installed shell reloads offline and restores each saved week', async ({ context, page, browserName }) => {
  test.skip(browserName === 'webkit' && process.platform === 'win32', 'Playwright WebKit does not consistently emulate service-worker offline requests on Windows.');
  const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
  const week = '2026-11-09';
  const offlineTimetable = {
    schoolId: school.id, weekStart: week, sourceWeekVerified: true, fetchedAt: '2026-11-09T01:00:00Z', sourceUpdatedAt: null, stale: false,
    records: [{ grade: 1, class: 1, date: week, period: 1, subject: '오프라인 수학', teacher: null, isChanged: false }],
  };
  const nextWeek = '2026-11-16';
  const nextTimetable = {
    ...offlineTimetable, weekStart: nextWeek,
    records: [{ ...offlineTimetable.records[0], date: nextWeek, subject: '오프라인 과학' }],
  };
  await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
  if (browserName === 'webkit') await page.addInitScript(({ school, offlineTimetable, nextTimetable }) => {
    localStorage.setItem('opensigan-school', JSON.stringify(school));
    localStorage.setItem('opensigan-offline-timetable-v3', JSON.stringify(
      [offlineTimetable, nextTimetable].map(data => ({ data, savedAt: Date.parse(data.fetchedAt) })),
    ));
  }, { school, offlineTimetable, nextTimetable });
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname === '/api/v1/timetable'
      ? (url.searchParams.get('week') === nextWeek ? nextTimetable : offlineTimetable)
      : { schools: url.pathname === '/api/v1/schools' ? [school] : [], stale: false } });
  });
  await page.goto('/');
  if (browserName === 'chromium') {
    await page.getByRole('combobox', { name: '학교 찾기' }).fill('봄빛');
    await page.getByRole('option', { name: /봄빛고등학교/ }).click();
    await expect(page.getByRole('table').getByText('오프라인 수학')).toBeVisible();
    await page.getByRole('button', { name: '다음 주' }).click();
    await expect(page.getByRole('table').getByText('오프라인 과학')).toBeVisible();
  }
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.unroute('**/api/v1/**');
  await page.route('**/api/v1/**', (route) => route.abort('internetdisconnected'));
  await context.setOffline(true);
  const navigation = await page.goto('/?offline=1');
  expect(navigation.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('heading', { name: school.name })).toBeVisible();
  await expect(page.getByText('이 기기에 저장된 시간표 · 최신 정보가 아닐 수 있어요')).toBeVisible();
  await expect(page.getByRole('table').getByText('오프라인 수학')).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '이미지 저장·공유' }).click();
  const download = await downloadPromise;
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await page.getByRole('button', { name: '다음 주' }).click();
  await expect(page.getByRole('table').getByText('오프라인 과학')).toBeVisible();
  await expect(page.getByText('이 기기에 저장된 시간표 · 최신 정보가 아닐 수 있어요')).toBeVisible();
});

test.describe('offline storage migration without a service worker', () => {
test.use({ serviceWorkers: 'block' });
  test('clearing offline timetables removes the restored view from both open tabs', async ({ context, page }) => {
    const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
    const time = '2026-11-09T02:00:00Z';
    const data = {
      schoolId: school.id, weekStart: '2026-11-09', sourceWeekVerified: true, stale: false,
      fetchedAt: time, sourceUpdatedAt: null, records: [
        { grade: 1, class: 1, date: '2026-11-09', period: 1, subject: '저장본 수학', teacher: null, isChanged: false },
      ],
    };
    const other = await context.newPage();
    await Promise.all([page.clock.setFixedTime(new Date(time)), other.clock.setFixedTime(new Date(time))]);
    await page.addInitScript(({ school, data, time }) => {
      localStorage.setItem('opensigan-school', JSON.stringify(school));
      localStorage.setItem('opensigan-offline-timetable-v3', JSON.stringify([{ data, savedAt: Date.parse(time) }]));
    }, { school, data, time });
    await context.route('**/api/v1/**', (route) => route.abort('internetdisconnected'));
    await page.goto('/');
    await other.goto('/');
    for (const tab of [page, other]) await expect(tab.getByRole('table').getByText('저장본 수학')).toBeVisible();

    const menu = page.getByRole('navigation', { name: '캘린더 메뉴' });
    await menu.getByRole('button', { name: '설정', exact: true }).click();
    await page.getByText('오프라인 시간표', { exact: true }).click();
    await page.getByRole('button', { name: '오프라인 시간표 지우기' }).click();
    await expect(page.getByRole('status').filter({ hasText: '오프라인 시간표를 지웠어요.' })).toBeVisible();
    await menu.getByRole('button', { name: '시간표', exact: true }).click();
    for (const tab of [page, other]) {
      await expect(tab.locator('#timetable-panel').getByText('저장본 수학')).toHaveCount(0);
      await expect(tab.locator('#timetable-panel').getByText('이 학교와 주에 저장된 시간표가 없어요.', { exact: false }).first()).toBeVisible();
    }
    expect(await page.evaluate(() => localStorage.getItem('opensigan-offline-timetable-v3'))).toBeNull();
  });

  test('fresh next week migrates a verified legacy timetable and wrong-week rows are rejected', async ({ page }) => {
    const school = { id: '2:봄빛고등학교', name: '봄빛고등학교', region: '서울' };
    const current = '2026-11-09', next = '2026-11-16';
    const legacy = {
      schoolId: school.id, weekStart: current, sourceWeekVerified: true, fetchedAt: '2026-11-09T01:00:00Z',
      sourceUpdatedAt: null, stale: false,
      records: [{ grade: 1, class: 1, date: current, period: 1, subject: '이전 저장본 수학', teacher: null, isChanged: false }],
    };
    await page.clock.setFixedTime(new Date('2026-11-09T02:00:00Z'));
    await page.addInitScript(({ school, legacy }) => {
      localStorage.setItem('opensigan-school', JSON.stringify(school));
      if (!localStorage.getItem('opensigan-offline-timetable-v3')) {
        localStorage.setItem('opensigan-offline-timetable-v2', JSON.stringify(legacy));
      }
    }, { school, legacy });
    let online = true;
    await page.route('**/api/v1/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname !== '/api/v1/timetable') return route.fulfill({ json: { schools: [], meals: [], changes: [] } });
      if (!online || url.searchParams.get('week') !== next) return route.abort('internetdisconnected');
      return route.fulfill({ json: { ...legacy, weekStart: next, records: [{ ...legacy.records[0], date: next, subject: '새 저장본 과학' }] } });
    });
    const panel = page.locator('#timetable-panel');
    await page.goto('/');
    await expect(panel.getByRole('table')).toContainText('이전 저장본 수학');
    await panel.getByRole('button', { name: '다음 주', exact: true }).click();
    await expect(panel.getByRole('table')).toContainText('새 저장본 과학');
    expect(await page.evaluate(() => localStorage.getItem('opensigan-offline-timetable-v2'))).toBeNull();
    online = false;
    await panel.getByRole('button', { name: '이번 주로', exact: true }).click();
    await page.reload();
    await expect(panel.getByRole('table')).toContainText('이전 저장본 수학');
    await page.evaluate(() => {
      const key = 'opensigan-offline-timetable-v3';
      const entries = JSON.parse(localStorage.getItem(key));
      entries.find(entry => entry.data.weekStart === '2026-11-09').data.records[0].date = '2026-11-16';
      localStorage.setItem(key, JSON.stringify(entries));
    });
    await page.reload();
    await expect(panel.getByText('이 학교와 주에 저장된 시간표가 없어요.', { exact: false }).first()).toBeVisible();
    await expect(panel.getByText('이전 저장본 수학')).toHaveCount(0);
  });
});
