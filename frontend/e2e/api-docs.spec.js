import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('home link uses the navigation style and remains keyboard accessible', async ({ page }) => {
  await page.goto('/api-docs.html');
  const home = page.getByRole('link', { name: '← Opencigan' });
  await expect(home).toHaveAttribute('href', '/');
  await expect(home).toHaveCSS('text-decoration-line', 'none');
  await page.keyboard.press('Tab');
  await expect(home).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/$/);
});

test('playground sends timetable filters and timed calendar parameters safely', async ({ page }) => {
  const requests = [];
  await page.route('https://api.example.test/api/v1/**', async (route) => {
    requests.push(new URL(route.request().url()));
    await route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' },
      body: requests.at(-1).pathname.endsWith('.ics') ? 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' : '{"records":[]}' });
  });
  await page.goto('/api-docs.html');
  await page.getByLabel('API server origin (optional)').fill('https://api.example.test');
  const timetable = page.locator('[data-path="/api/v1/timetable"]');
  await timetable.getByLabel('Grade (optional)').fill('2');
  await timetable.getByLabel('Class (optional)').fill('11');
  await timetable.getByLabel('Teacher contains (optional)').fill('김');
  await timetable.getByRole('button', { name: 'Try request' }).click();
  await expect(timetable.locator('.result')).toContainText('"records": []');
  expect(requests[0].searchParams.get('teacher')).toBe('김');
  expect(requests[0].searchParams.get('class')).toBe('11');
  const calendar = page.locator('[data-path="/api/v1/timetable.ics"]');
  await calendar.getByLabel('Mode', { exact: true }).fill('timed');
  await calendar.getByLabel('Times for timed mode (optional)').fill('1:0900-0950');
  await calendar.getByRole('button', { name: 'Try request' }).click();
  await expect(calendar.locator('.result')).toContainText('BEGIN:VCALENDAR');
  expect(requests[1].searchParams.get('times')).toBe('1:0900-0950');
  await page.getByLabel('API server origin (optional)').fill('https://user:secret@api.example.test');
  await timetable.getByRole('button', { name: 'Try request' }).click();
  await expect(timetable.locator('.result')).toContainText('Enter a valid API server origin');
  expect(requests).toHaveLength(2);
});

test('playground follows the site language and preserves the request form when switched', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('opensigan-locale')) localStorage.setItem('opensigan-locale', 'ko');
  });
  await page.goto('/api-docs.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByText('백엔드 프로세스가 응답하는지 확인합니다.', { exact: false })).toBeVisible();
  await expect(page.getByText('Process liveness; upstream providers are not checked.')).toBeHidden();
  const origin = page.getByLabel('API 서버 주소 (선택)');
  await origin.fill('https://api.example.test/path');
  const status = page.locator('[data-path="/api/v1/status"]');
  await status.getByRole('button', { name: '요청 보내기' }).click();
  await expect(status.locator('.result')).toContainText('올바른 API 서버 주소');
  await page.getByLabel('Language / 언어').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText('Process liveness; upstream providers are not checked.')).toBeVisible();
  await expect(page.getByLabel('API server origin (optional)')).toHaveValue('https://api.example.test/path');
  await expect(status.locator('.result')).toContainText('Enter a valid API server origin');
  await page.reload();
  await expect(page.getByLabel('Language / 언어')).toHaveValue('en');
});

test('feed playground preserves the chosen format and omits an unset week', async ({ page }) => {
  const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><title>&lt;observed&gt;</title></feed>';
  await page.route('**/api/v1/timetable/history.rss?**', route => route.fulfill({ contentType: 'application/atom+xml', body: xml }));
  await page.goto('/api-docs.html');
  const feed = page.locator('[data-path="/api/v1/timetable/history.rss"]');
  await feed.getByLabel('Feed format').selectOption('atom');
  await feed.getByLabel('Grouping').selectOption('daily');
  await feed.getByLabel('Subject contains (optional)').fill('수학&과학');
  const request = page.waitForRequest('**/api/v1/timetable/history.rss?**');
  await feed.getByRole('button', { name: 'Try request' }).click();
  const sent = await request;
  const params = new URL(sent.url()).searchParams;
  expect(params.get('format')).toBe('atom');
  expect(params.get('group')).toBe('daily');
  expect(params.get('subject')).toBe('수학&과학');
  expect(params.has('week')).toBe(false);
  expect(sent.headers().accept).toBe('application/atom+xml');
  await expect(feed.locator('.result')).toContainText(xml);
});

test('Cloudflare custom domain uses same-origin API without an explicit origin', async ({ page }) => {
  const hostname = 'opencigan.mcv.kr';
  const requestUrls = [];

  await page.route(`https://${hostname}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api-docs.html') {
      return route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: readFileSync(new URL('../public/api-docs.html', import.meta.url), 'utf8'),
      });
    }
    if (url.pathname === '/api/v1/status') {
      requestUrls.push(url.toString());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"status":"ok","scope":"process liveness"}',
      });
    }
    return route.fulfill({ status: 200, body: '' });
  });

  await page.goto(`https://${hostname}/api-docs.html`);
  await expect(page.getByLabel('API server origin (optional)')).toHaveValue('');
  const statusEndpoint = page.locator('[data-path="/api/v1/status"]');
  await statusEndpoint.getByRole('button', { name: 'Try request' }).click();
  await expect(statusEndpoint.locator('.result')).toContainText('HTTP 200');
  expect(requestUrls).toEqual([`https://${hostname}/api/v1/status`]);
});
