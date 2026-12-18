import { test, expect } from '@playwright/test';

test.skip(process.env.VITE_CLOUD_SETTINGS_ENABLED !== '1', '클라우드 설정을 켠 테스트 빌드에서 검증합니다.');

test('encrypted settings can be restored on a second browser and deleted', async ({ browser }) => {
  const school = { id: '1:테스트학교', name: '테스트학교', region: '서울' };
  let document = null;
  let waitForRead = null, markReadStarted = null;
  const contexts = [];
  async function setup() {
    const context = await browser.newContext({ serviceWorkers: 'block' }); contexts.push(context);
    await context.addInitScript(s => localStorage.setItem('opensigan-school', JSON.stringify(s)), school);
    await context.addInitScript(() => {
      const fetch = window.fetch;
      window.fetch = (url, options) => {
        if (String(url).endsWith('/api/v1/cloud-settings') && options?.method === 'GET') {
          window.lastCloudReadSignal = options.signal;
        }
        return fetch(url, options);
      };
    });
    await context.route('**/api/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/v1/cloud-settings') {
        if (request.method() === 'GET') {
          if (waitForRead) { markReadStarted(); await waitForRead; }
          return route.fulfill(document ? { json: document } : { status: 404, json: {code:'not_found'} });
        }
        if (request.method() === 'PUT') {
          const data = request.postDataJSON();
          if (data.revision !== (document?.revision ?? 0)) return route.fulfill({status:409, json:{code:'conflict'}});
          document = { revision:data.revision+1, updatedAt: 1794000000, ciphertext:data.ciphertext };
          return route.fulfill({json:{code:'ok',revision:document.revision}});
        }
        if (request.method() === 'DELETE') { document = null; return route.fulfill({json:{code:'deleted'}}); }
      }
      if (url.pathname === '/api/v1/timetable') return route.fulfill({json:{schoolId:school.id, weekStart:url.searchParams.get('week'), stale:false, fetchedAt:'2026-11-09T01:00:00Z', sourceUpdatedAt:null, records:[{grade:1,class:1,date:'2026-11-09',period:1,subject:'수학',teacher:null,isChanged:false}]}});
      return route.fulfill({json:{schools:[],meals:[],changes:[],stale:false}});
    });
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('button', {name:'설정', exact:true}).click();
    await page.getByText('설정 백업·복원', {exact:true}).click();
    return page;
  }
  try {
    const first = await setup();
    const teachers = page => page.getByLabel('시간표에 교사 표시', { exact: true });
    const dates = page => page.getByLabel('주간 시간표 머리글에 날짜 표시', { exact: true });
    await first.getByText('시간표 표시 설정', {exact:true}).click();
    await teachers(first).uncheck();
    await first.getByRole('button', {name:'새 코드 만들기'}).click();
    const code = await first.getByLabel('복구 코드', {exact:true}).inputValue();
    expect(code).toHaveLength(43);
    const input = first.getByLabel('복구 코드', { exact: true });
    await expect(input).toHaveAttribute('type', 'password');
    await first.getByRole('button', { name: '복구 코드 보기' }).press('Enter');
    await expect(input).toHaveAttribute('type', 'text');
    await first.getByRole('button', { name: '복구 코드 숨기기' }).press('Space');
    await expect(input).toHaveAttribute('type', 'password');
    await first.getByRole('button', {name:'현재 설정 저장'}).click();
    await expect(first.getByRole('status').filter({hasText:'클라우드에 저장'})).toBeVisible();
    expect(Buffer.from(document.ciphertext, 'base64').includes(Buffer.from(school.name))).toBe(false);
    const savedRevision = document.revision;
    let resumeSave;
    const saveReadStarted = new Promise(resolve => { markReadStarted = resolve; });
    waitForRead = new Promise(resolve => { resumeSave = resolve; });
    await first.getByRole('button', {name:'현재 설정 저장'}).click();
    await saveReadStarted;
    await dates(first).uncheck();
    resumeSave();
    waitForRead = null;
    await expect(first.getByRole('status').filter({hasText:'설정이 변경됐어요'})).toBeVisible();
    expect(document.revision).toBe(savedRevision);
    await dates(first).check();
    const second = await setup();
    await second.getByLabel('복구 코드', {exact:true}).fill(code);
    await second.getByRole('button', {name:'저장된 설정 확인'}).click();
    await expect(second.getByText('학교: 테스트학교', {exact:false})).toBeVisible();
    await expect(teachers(second)).toBeChecked();
    await second.getByRole('button', {name:'이 기기에 불러오기'}).click();
    await second.locator('.cloud-settings').getByRole('button', {name:'취소', exact:true}).click();
    await expect(teachers(second)).toBeChecked();
    await second.getByRole('button', {name:'이 기기에 불러오기'}).click();
    document.revision += 1;
    await second.getByRole('button', {name:'저장된 설정 적용'}).click();
    await expect(second.getByRole('status').filter({hasText:'다른 기기에서 변경'})).toBeVisible();
    await expect(teachers(second)).toBeChecked();
    await second.getByRole('button', {name:'저장된 설정 확인'}).click();
    await second.getByRole('button', {name:'이 기기에 불러오기'}).click();
    let resumeRead;
    const readStarted = new Promise(resolve => { markReadStarted = resolve; });
    waitForRead = new Promise(resolve => { resumeRead = resolve; });
    await second.getByRole('button', {name:'저장된 설정 적용'}).click();
    await readStarted;
    await second.getByText('시간표 표시 설정', {exact:true}).click();
    await dates(second).uncheck();
    resumeRead();
    waitForRead = null;
    await expect(second.getByRole('status').filter({hasText:'이 기기의 설정이 바뀌었어요'})).toBeVisible();
    await expect(dates(second)).not.toBeChecked();
    await expect(teachers(second)).toBeChecked();
    await dates(second).check();
    await second.getByRole('button', {name:'저장된 설정 확인'}).click();
    await second.getByRole('button', {name:'이 기기에 불러오기'}).click();
    const leavingReadStarted = new Promise(resolve => { markReadStarted = resolve; });
    waitForRead = new Promise(resolve => { resumeRead = resolve; });
    await second.getByRole('button', {name:'저장된 설정 적용'}).click();
    await leavingReadStarted;
    const menu = second.getByRole('navigation', {name:'캘린더 메뉴'});
    await menu.getByRole('button', {name:'시간표', exact:true}).click();
    await expect(second.locator('.cloud-settings')).toHaveCount(0);
    await expect.poll(() => second.evaluate(() => window.lastCloudReadSignal.aborted)).toBe(true);
    resumeRead();
    waitForRead = null;
    await menu.getByRole('button', {name:'설정', exact:true}).click();
    await expect(teachers(second)).toBeChecked();
    await expect(second.getByLabel('복구 코드', {exact:true})).toHaveValue('');
    await second.getByLabel('복구 코드', {exact:true}).fill(code);
    await second.getByRole('button', {name:'저장된 설정 확인'}).click();
    await second.getByRole('button', {name:'이 기기에 불러오기'}).click();
    await second.getByRole('button', {name:'저장된 설정 적용'}).click();
    await expect(second.getByRole('status').filter({hasText:'이 기기에 적용'})).toBeVisible();
    await expect(teachers(second)).not.toBeChecked();
    await second.reload();
    await second.getByRole('button', {name:'설정', exact:true}).click();
    await expect(teachers(second)).not.toBeChecked();
    await second.getByText('설정 백업·복원', {exact:true}).click();
    await second.getByLabel('복구 코드', {exact:true}).fill(code);
    second.on('dialog', dialog => dialog.accept());
    await second.getByRole('button', {name:'저장된 설정 확인'}).click();
    await second.getByRole('button', {name:'서버 설정 삭제'}).click();
    await expect(second.getByRole('status').filter({hasText:'설정을 삭제'})).toBeVisible();
    expect(document).toBeNull();
  } finally { await Promise.all(contexts.map(context => context.close())); }
});
