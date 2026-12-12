import { expect, test } from '@playwright/test';

const id = 'a'.repeat(24);
const token = 'b'.repeat(43);

async function mockSubscription(page, enabled, calls, schedule = null, rejectPut = null, sharedTemplate = undefined, saveDelay = 0) {
  await page.route('**/api/v1/webhooks/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/schedule')) {
      calls.push({ method: request.method(), body: request.postDataJSON(), authorization: request.headers().authorization });
      if (!enabled) return route.fulfill({ status: 503, json: { code: 'scheduler_disabled' } });
      if (request.method() === 'GET') return route.fulfill({ json: { schedule } });
      if (request.method() === 'PUT' && rejectPut) return route.fulfill({ status: rejectPut.status, json: { error: rejectPut.error } });
      if (request.method() === 'PUT') {
        if (saveDelay) await new Promise(resolve => setTimeout(resolve, saveDelay));
        return route.fulfill({ json: { schedule: request.postDataJSON() } });
      }
      return route.fulfill({ json: { deleted: true } });
    }
    if (path.endsWith('/template/preview')) {
      calls.push({ method: request.method(), body: request.postDataJSON(), authorization: request.headers().authorization });
      return route.fulfill({ json: { payload: { content: '수업 준비: 체육 · 1교시, 3교시' } } });
    }
    if (path.endsWith('/test')) {
      calls.push({ method: request.method(), body: request.postDataJSON(), authorization: request.headers().authorization });
      return route.fulfill({ json: { eventId: 'test_example' } });
    }
    if (path.endsWith('/deliveries')) return route.fulfill({ json: { deliveries: [] } });
    if (path.endsWith('/template')) return sharedTemplate === undefined ? route.fulfill({ status: 503 }) : route.fulfill({ json: sharedTemplate });
    return route.fulfill({ json: { school: '2:예시학교', grade: 2, classroom: 3, provider: 'discord', dropped_events: 0, filters: {} } });
  });
  await page.goto(`/webhooks.html#id=${id}&token=${token}`);
  await expect(page.locator('#manage')).toBeVisible();
}

async function saveSchedule(page) {
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT'
      && new URL(response.url()).pathname.endsWith(`/webhooks/${id}/schedule`)),
    page.getByRole('button', { name: '일정 저장' }).click(),
  ]);
  expect(response.ok()).toBe(true);
  await expect(page.locator('#state')).toContainText('저장했어요');
  return response.request().postDataJSON();
}

test('disabled scheduler does not expose a nonworking form', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, false, calls);
  await expect(page.locator('#schedule-editor')).toBeHidden();
  await expect(page.getByRole('button', { name: '조건 저장' })).toBeVisible();
});

test('subject without custom message previews the saved shared template', async ({ page }) => {
  const calls = [];
  const schedule = { mode: 'subject_prep', time: '07:30', subject: '체육', subjects: ['체육'],
    subjectOptions: [{ subject: '체육', time: '07:30', message: null }] };
  await mockSubscription(page, true, calls, schedule, null, { template: '저장됨 {after}', discordEmbed: false, provider: 'discord' });
  await page.locator('#template-body').fill('저장되지 않은 문구');
  const gym = page.locator('#subject-options fieldset').filter({ hasText: '체육' });
  await gym.getByRole('button', { name: '문구 미리보기' }).click();
  await expect(gym.getByRole('status')).toContainText('예시:');
  expect(calls.find(call => call.body?.subject === '체육').body).toEqual({
    template: '저장됨 {after}', subject: '체육', discordEmbed: false,
  });
});

test('schedule can be saved and canceled with the management token', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls);
  await expect(page.locator('#schedule-explanation')).toContainText('변경이 관측되면');
  await page.getByLabel('알림 방식').selectOption('subject_prep');
  await expect(page.locator('#schedule-explanation')).toContainText('원본 과목명과 정확히 일치');
  await expect(page.locator('#schedule-timing')).toContainText('수업 준비 알림은 당일에만 보내며');
  await page.getByLabel('예약 시각').fill('07:20');
  await page.locator('#schedule-subjects').fill('체육');
  await page.getByRole('button', { name: '일정 저장' }).click();
  await expect(page.locator('#state')).toContainText('저장');
  expect(calls.find(call => call.method === 'PUT')).toEqual({
    method: 'PUT', body: { mode: 'subject_prep', time: '07:20', subject: '체육' }, authorization: `Bearer ${token}`,
  });
  await page.getByRole('button', { name: '일정 사용 안 함' }).click();
  await expect(page.locator('#state')).toContainText('껐어요');
  expect(calls.some(call => call.method === 'DELETE' && call.authorization === `Bearer ${token}`)).toBeTruthy();
  await expect(page.getByLabel('예약 시각')).toBeHidden();
});

test('plural subjects are trimmed and sent with the legacy primary subject', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls);
  await page.getByLabel('알림 방식').selectOption('subject_prep');
  await page.locator('#schedule-subjects').fill('체육\n 수학 ');
  await page.getByRole('button', { name: '일정 저장' }).click();
  await expect(page.locator('#state')).toContainText('저장');
  expect(calls.find(call => call.method === 'PUT').body).toEqual({
    mode: 'subject_prep', time: '07:30', subject: '체육', subjects: ['체육', '수학'],
  });
});

test('individual subject times and messages round-trip without losing settings', async ({ page }) => {
  const calls = [];
  const schedule = { mode: 'subject_prep', time: '07:30', subject: '체육', subjects: ['체육', '수학'],
    subjectOptions: [{ subject: '체육', time: '07:20', message: '준비 {period}교시' },
      { subject: '수학', time: '08:00', message: null }] };
  await mockSubscription(page, true, calls, schedule);
  await expect(page.getByLabel('과목별 시각과 문구 설정')).toBeChecked();
  const gym = page.locator('#subject-options fieldset').filter({ hasText: '체육' });
  await gym.getByRole('button', { name: '문구 미리보기' }).click();
  await expect(gym.getByRole('status')).toContainText('예시: 수업 준비: 체육');
  expect(calls.find(call => call.body?.subject === '체육' && call.body?.template).body).toEqual({
    template: '준비 {period}교시', subject: '체육', discordEmbed: false,
  });
  page.once('dialog', dialog => dialog.dismiss());
  await gym.getByRole('button', { name: '예시 알림 시험 전송' }).click();
  expect(calls.filter(call => call.method === 'POST' && call.body?.subject === '체육')).toHaveLength(1);
  page.once('dialog', dialog => dialog.accept());
  await gym.getByRole('button', { name: '예시 알림 시험 전송' }).click();
  await expect(page.locator('#state')).toContainText('대기열');
  expect(calls.filter(call => call.method === 'POST' && call.body?.subject === '체육')).toHaveLength(2);
  const math = page.locator('#subject-options fieldset').filter({ hasText: '수학' });
  await math.getByLabel('알림 시각').fill('08:10');
  await math.getByLabel('알림 문구').fill('수학 {period}교시');
  await page.getByRole('button', { name: '일정 저장' }).click();
  await expect(page.locator('#state')).toContainText('저장');
  expect(calls.find(call => call.method === 'PUT').body).toEqual({ ...schedule,
    subjectOptions: [schedule.subjectOptions[0], { subject: '수학', time: '08:10', message: '수학 {period}교시' }] });
  await page.getByLabel('과목별 시각과 문구 설정').uncheck();
  expect((await saveSchedule(page)).subjectOptions).toBeNull();
});

test('existing plural schedule sends subjects null when changing mode', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls, { mode: 'subject_prep', time: '07:30', subject: '체육', subjects: ['체육', '수학'] });
  await expect(page.locator('#schedule-subjects')).toHaveValue('체육\n수학');
  await page.getByLabel('알림 방식').selectOption('daily_summary');
  expect(await saveSchedule(page)).toEqual({
    mode: 'daily_summary', time: '07:30', subject: null, subjects: null,
  });
});

test('saving one subject ends plural-contract mode for later saves', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls, { mode: 'subject_prep', time: '07:30', subject: '체육', subjects: ['체육', '수학'] }, null, undefined, 100);
  await page.locator('#schedule-subjects').fill('체육');
  expect((await saveSchedule(page)).subjects).toEqual(['체육']);
  await page.getByLabel('알림 방식').selectOption('daily_summary');
  expect(await saveSchedule(page)).toEqual({
    mode: 'daily_summary', time: '07:30', subject: null,
  });
});

test('rejected plural schedule shows common status guidance and preserves entered subjects', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls, null, { status: 400, error: 'subjects field is unsupported' });
  await page.getByLabel('알림 방식').selectOption('subject_prep');
  await page.locator('#schedule-subjects').fill('체육\n수학');
  await page.getByRole('button', { name: '일정 저장' }).click();
  await expect(page.locator('#state')).toContainText('(400)');
  await expect(page.locator('#schedule-subjects')).toHaveValue('체육\n수학');
});

test('ambiguous legacy subject containing a newline is not editable', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls, { mode: 'subject_prep', time: '07:30', subject: '체육\n수학' });
  await expect(page.locator('#schedule-editor')).toBeHidden();
  expect(calls.some(call => call.method === 'PUT')).toBeFalsy();
});

test('inconsistent plural schedule response is not editable', async ({ page }) => {
  const calls = [];
  await mockSubscription(page, true, calls, { mode: 'subject_prep', time: '07:30', subject: '체육', subjects: ['수학', '체육'] });
  await expect(page.locator('#schedule-editor')).toBeHidden();
  expect(calls.some(call => call.method === 'PUT')).toBeFalsy();
});

test('late schedule response is not shown after changing subscriptions', async ({ page }) => {
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { started = resolve; });
  await page.route('**/api/v1/webhooks/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/schedule')) {
      started();
      await waiting;
      try { await route.fulfill({ json: { schedule: { mode: 'daily_summary', time: '07:30', subject: null } } }); } catch { /* Request was canceled. */ }
      return;
    }
    if (path.endsWith('/deliveries')) return route.fulfill({ json: { deliveries: [] } });
    if (path.endsWith('/template')) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { school: '2:예시학교', grade: 2, classroom: 3, provider: 'discord', dropped_events: 0, filters: {} } });
  });
  await page.goto(`/webhooks.html#id=${id}&token=${token}`);
  await requested;
  await expect(page.locator('#manage')).toBeVisible();
  const canceled = page.waitForEvent('requestfailed', request => request.url().endsWith('/schedule'));
  await page.getByLabel('구독 ID').fill('c'.repeat(24));
  release();
  await canceled;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('#schedule-editor')).toBeHidden();
});

test('late cancellation does not reset a different subscription form', async ({ page }) => {
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { started = resolve; });
  await page.route('**/api/v1/webhooks/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/schedule')) {
      if (request.method() === 'DELETE') {
        started();
        await waiting;
        try { await route.fulfill({ json: { deleted: true } }); } catch { /* Request was canceled. */ }
        return;
      }
      return route.fulfill({ json: { schedule: null } });
    }
    if (path.endsWith('/deliveries')) return route.fulfill({ json: { deliveries: [] } });
    if (path.endsWith('/template')) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { school: '2:예시학교', grade: 2, classroom: 3, provider: 'discord', dropped_events: 0, filters: {} } });
  });
  await page.goto(`/webhooks.html#id=${id}&token=${token}`);
  await expect(page.locator('#schedule-editor')).toBeVisible();
  await page.getByLabel('알림 방식').selectOption('daily_summary');
  await page.getByLabel('예약 시각').fill('18:20');
  await page.getByRole('button', { name: '일정 사용 안 함' }).click();
  await requested;
  const canceled = page.waitForEvent('requestfailed', request => request.url().endsWith('/schedule') && request.method() === 'DELETE');
  await page.getByLabel('구독 ID').fill('c'.repeat(24));
  release();
  await canceled;
  await page.waitForFunction(() => !document.querySelector('#schedule-reset').disabled);
  await expect(page.locator('#schedule-mode')).toHaveValue('daily_summary');
  await expect(page.locator('#schedule-time')).toHaveValue('18:20');
});
