import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('정규 API 경로, 매개변수와 오류를 처리한다', async (t) => {
  globalThis.location = { hostname: 'localhost', origin: 'https://example.test' };
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(url);
    return { ok: true, json: async () => ({ schools: [], records: [], meals: [], changes: [] }) };
  };
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const api = await server.ssrLoadModule('/src/api.ts');
    const calendar = new URL(api.timetableSubscriptionUrl('1:학교', 1, 2, 'timed', { 1: { start: '09:00', end: '09:50' } }));
    assert.equal(calendar.searchParams.get('mode'), 'timed');
    assert.equal(calendar.searchParams.get('times'), '1:0900-0950');
    const weekdays = { 3: { 2: { start: '11:00', end: '11:50' } }, 2: { 1: { start: '10:00', end: '10:50' } } };
    const weekly = new URL(api.timetableSubscriptionUrl('1:학교', 1, 2, 'timed', { 1: { start: '09:00', end: '09:50' }, 2: { start: '10:00', end: '' } }, weekdays));
    assert.equal(weekly.searchParams.get('times'), '1:0900-0950');
    assert.equal(weekly.searchParams.get('weekday_times'), '2.1:1000-1050,3.2:1100-1150');
    const summary = new URL(api.timetableSubscriptionUrl('1:학교', 1, 2, 'summary', {}, weekdays));
    assert.equal(summary.searchParams.has('weekday_times'), false);
    await api.searchSchools('서울 학교');
    await api.searchNeisSchools('서울 학교');
    await api.getTimetable('comci/1', '2026-11-09');
    await api.getTimetableHistory('comci:학교', '2026-11-09', 'cursor / 1');
    await api.getMeals('neis/2', '2026-11-09', '2026-11-15');
    assert.deepEqual(requests, [
      '/api/v1/schools?q=%EC%84%9C%EC%9A%B8%20%ED%95%99%EA%B5%90',
      '/api/v1/neis/schools?q=%EC%84%9C%EC%9A%B8%20%ED%95%99%EA%B5%90',
      '/api/v1/timetable?school=comci%2F1&week=2026-11-09',
      '/api/v1/timetable/history?school=comci%3A%ED%95%99%EA%B5%90&week=2026-11-09&cursor=cursor%20%2F%201',
      '/api/v1/meals?school=neis%2F2&from=2026-11-09&to=2026-11-15',
    ]);
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(api.getMeals('neis/2', '2026-11-09', '2026-11-15'), /일시적으로 이용할 수 없어요/);
    globalThis.fetch = async () => Response.json({ code: 'history_disabled' }, { status: 503 });
    await assert.rejects(api.getTimetableHistory('school', '2026-11-09'), (error) => error.code === 'history_disabled');
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(api.searchSchools('서울'), /서버에 연결할 수 없어요/);
    globalThis.fetch = async () => new Response('<html>invalid response</html>', { status: 200 });
    await assert.rejects(api.searchSchools('서울'), /서버 응답을 읽을 수 없어요/);
    for (const body of [null, [], {}, { schools: null }, { schools: {} }]) {
      globalThis.fetch = async () => Response.json(body);
      await assert.rejects(api.searchSchools('서울'), /서버 응답을 읽을 수 없어요/);
    }
    for (const [body, request] of [
      [{ schools: [null] }, () => api.searchSchools('서울')],
      [{ schools: [{ id: '1:학교', name: '학교' }] }, () => api.searchSchools('서울')],
      [{ schools: [{ id: 'B10:1234567', name: '학교', region: null, address: 3 }] }, () => api.searchNeisSchools('서울')],
      [{ records: [null] }, () => api.getTimetable('1:학교', '2026-11-09')],
      [{ records: [{ grade: 1, class: 1, date: '2026-11-09', period: 1, subject: '수학', teacher: null }] }, () => api.getTimetable('1:학교', '2026-11-09')],
      [{ meals: [{ date: '2026-11-09', type: '중식', dishes: [null] }] }, () => api.getMeals('1:학교', '2026-11-09', '2026-11-09')],
      [{ meals: [{ date: '2026-02-30', type: '중식', dishes: [] }] }, () => api.getMeals('1:학교', '2026-02-28', '2026-02-28')],
      [{ changes: [{ observedAt: '2026-11-09T00:00:00Z', grade: 1, class: 1, date: '2026-11-09', period: 1, type: 'changed', before: null, after: { subject: '수학', teacher: 3 } }] }, () => api.getTimetableHistory('1:학교', '2026-11-09')],
      [{ changes: [{ observedAt: '2026-11-09T00:00:00Z', grade: 1, class: 1, date: 'not-a-date', period: 1, type: 'changed', before: null, after: null }] }, () => api.getTimetableHistory('1:학교', '2026-11-09')],
    ]) {
      globalThis.fetch = async () => Response.json(body);
      await assert.rejects(request(), /서버 응답을 읽을 수 없어요/);
    }
    globalThis.fetch = async () => Response.json({ schools: [{ id: 'B10:1234567', name: '학교', region: null, address: null }] });
    assert.equal((await api.searchNeisSchools('서울')).schools[0].address, null);
    globalThis.fetch = async () => Response.json({ records: [{ grade: 1, class: '1', date: '2026-11-09', period: 1, subject: '수학', teacher: null, isChanged: false }] });
    assert.equal((await api.getTimetable('1:학교', '2026-11-09')).records.length, 1);
    globalThis.fetch = async () => Response.json({ records: [] });
    assert.deepEqual((await api.getTimetable('school', '2026-11-09')).records, []);
    await assert.rejects(api.getMeals('school', '2026-11-09', '2026-11-15'), /서버 응답을 읽을 수 없어요/);
    globalThis.fetch = async () => ({ ok: true, json: async () => { throw new TypeError('body stream failed'); } });
    await assert.rejects(api.searchSchools('서울'), /서버에 연결할 수 없어요/);

    const deadline = new AbortController();
    t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
    globalThis.fetch = async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const caller = new AbortController();
    const canceled = api.searchSchools('서울', caller.signal);
    caller.abort();
    await assert.rejects(canceled, { name: 'AbortError' });
    const pending = api.searchSchools('서울');
    deadline.abort();
    await assert.rejects(pending, /서버 응답이 늦어요/);
  } finally { await server.close(); }
});

test('client deadline can expire before an upstream response arrives', async (t) => {
  globalThis.location = { hostname: 'localhost', origin: 'https://example.test' };
  const deadline = new AbortController();
  let budget;
  t.mock.method(AbortSignal, 'timeout', (ms) => { budget = ms; return deadline.signal; });
  let finishUpstream;
  globalThis.fetch = (_url, { signal }) => new Promise((resolve, reject) => {
    finishUpstream = () => resolve(Response.json({ schools: [], stale: false }));
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const api = await server.ssrLoadModule('/src/api.ts');
    const pending = api.searchSchools('서울');
    assert.equal(budget, 45_000);
    deadline.abort();
    await assert.rejects(pending, /서버 응답이 늦어요/);
    finishUpstream();
  } finally { await server.close(); }
});
