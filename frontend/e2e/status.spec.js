import { expect, test } from '@playwright/test';

test('public status reports only backend liveness and recovers after errors', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/v1/status', (route) => {
    calls++;
    if (calls === 2) return route.fulfill({ status: 503, body: 'unavailable' });
    if (calls === 3) return route.fulfill({ json: { status: 'ok', scope: 'other' } });
    return route.fulfill({ json: { status: 'ok', scope: 'process liveness' } });
  });
  await page.goto('/status.html');
  const status = page.getByRole('status');
  await expect(status).toHaveText('백엔드 프로세스가 응답합니다.');
  await expect(page.locator('#checked')).toContainText('마지막 확인');
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: '다시 확인' }).click();
    await expect(status).toHaveText('백엔드 응답을 확인하지 못했습니다.');
  }
  await page.getByRole('button', { name: '다시 확인' }).click();
  await expect(status).toHaveText('백엔드 프로세스가 응답합니다.');
  await expect(page.getByText('시간표 원본과 급식 제공처의 상태는 포함되지 않습니다.', { exact: false })).toBeVisible();
});

test('status page language selection persists without repeating the status request', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/v1/status', (route) => {
    calls++;
    return route.fulfill({ json: { status: 'ok', scope: 'process liveness' } });
  });
  await page.goto('/status.html');
  await expect(page.getByRole('status')).toHaveText('백엔드 프로세스가 응답합니다.');
  await page.getByLabel('이 페이지 언어 / Page language').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('status')).toHaveText('The backend process is responding.');
  await expect(page.locator('#checked')).toContainText('KST');
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  expect(calls).toBe(1);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Service status' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('The backend process is responding.');
  await page.getByLabel('이 페이지 언어 / Page language').selectOption('ko');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByRole('status')).toHaveText('백엔드 프로세스가 응답합니다.');
});
