import { expect, test } from '@playwright/test';

test('404 page uses the saved language and keeps its home link', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('opensigan-locale', 'en'));
  await page.goto('/404.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/');
  await page.getByLabel('이 페이지 언어 / Page language').selectOption('ko');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('opensigan-locale'))).toBe('ko');
});

test('404 language switching works when browser storage is unavailable', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }));
  await page.goto('/404.html');
  await expect(page.getByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeVisible();
  await page.getByLabel('이 페이지 언어 / Page language').selectOption('en');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
