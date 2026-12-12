import { chromium } from '@playwright/test';

const browser = await chromium.launch();
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
    try {
      const response = await page.goto('https://opencigan.mcv.kr/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (response.status() !== 200) throw new Error('Public HTML did not return 200');
      const search = page.getByLabel('학교 찾기', { exact: true });
      await search.waitFor({ state: 'visible', timeout: 15000 });
      const schoolsResponse = page.waitForResponse((result) =>
        result.url().includes('/api/v1/schools?') && result.status() === 200, { timeout: 30000 });
      await search.fill('대전');
      const schools = (await (await schoolsResponse).json()).schools;
      if (!schools.length) throw new Error('Public school search returned no results');
      async function readWeek(control) {
        const [result] = await Promise.all([
          page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/timetable', { timeout: 45000 }),
          control.click(),
        ]);
        const query = new URL(result.url()).searchParams;
        if (query.get('school') !== schools[0].id) throw new Error('Unexpected school selection');
        return { status: result.status(), week: query.get('week'), data: await result.json() };
      }
      let result = await readWeek(page.locator('.school-option').first());
      const kstDay = new Date(Date.now() + 9 * 3600000).getUTCDay();
      if ([0, 6].includes(kstDay) && ((result.status === 404 && result.data?.code === 'week_unavailable') ||
          (result.status === 503 && result.data?.code === 'upstream_unavailable'))) {
        if (result.status === 503) console.warn('::warning::Weekend upstream unavailable. Checking the next week once.');
        const next = new Date(result.week + 'T00:00:00Z');
        next.setUTCDate(next.getUTCDate() + 7);
        result = await readWeek(page.locator('#timetable-panel').getByRole('button', { name: '다음 주', exact: true }));
        if (result.week !== next.toISOString().slice(0, 10)) throw new Error('Week navigation failed');
      }
      if (result.status !== 200 || !result.week || result.data?.weekStart !== result.week ||
          result.data.schoolId !== schools[0].id || !Array.isArray(result.data.records)) {
        throw new Error(`Invalid timetable response (HTTP ${result.status})`);
      }
      await page.locator('#timetable-panel').waitFor({ state: 'visible', timeout: 15000 });
      console.log(`Public browser flow passed at ${viewport.width}px`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
