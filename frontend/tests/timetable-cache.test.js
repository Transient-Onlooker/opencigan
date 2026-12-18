import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/timetable-cache.ts', import.meta.url), 'utf8');
const exports = {};
runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, AbortController });

test('week cache isolates instances, expires at the deadline and evicts oldest writes', () => {
  const cache = exports.createTimetableCache();
  const other = exports.createTimetableCache();
  for (let i = 1; i <= 4; i++) cache.put(`school\0week${i}`, { id: i }, 100);
  assert.equal(cache.get('school\0week1', 99).data.id, 1);
  assert.equal(cache.get('school\0week1', 100), undefined);
  cache.put('school\0week1', { id: 10 }, 200);
  cache.put('other\0week1', { id: 5 }, 200);
  assert.equal(cache.get('school\0week2', 99), undefined);
  assert.equal(cache.get('school\0week1', 101).data.id, 10);
  assert.equal(other.get('school\0week1', 1), undefined);
});

test('cache reads do not change eviction order and replacement moves a week to the end', () => {
  const cache = exports.createTimetableCache(2);
  cache.put('a', { id: 1 }, 100);
  cache.put('b', { id: 2 }, 100);
  cache.get('a', 1);
  cache.put('c', { id: 3 }, 100);
  assert.equal(cache.get('a', 1), undefined);
  cache.put('b', { id: 20 }, 100);
  cache.put('d', { id: 4 }, 100);
  assert.equal(cache.get('c', 1), undefined);
  assert.equal(cache.get('b', 1).data.id, 20);
});

test('a new timetable request cancels only the previous request in the same session', () => {
  const session = exports.createTimetableSession();
  const other = exports.createTimetableSession();
  const first = session.begin();
  const independent = other.begin();
  const next = session.begin();
  assert.equal(first.signal.aborted, true);
  assert.equal(next.signal.aborted, false);
  assert.equal(independent.signal.aborted, false);
  session.cancel();
  assert.equal(next.signal.aborted, true);
  assert.equal(independent.signal.aborted, false);
});

test('timetable session publishes independent state snapshots', () => {
  let first;
  let second;
  const session = exports.createTimetableSession((state) => { first = state; });
  const other = exports.createTimetableSession((state) => { second = state; });
  session.update({ loading: true, refreshAt: 100 });
  first.loading = false;
  session.update({ error: 'offline' });
  other.update({ fromDevice: true });
  assert.equal(first.loading, true);
  assert.equal(first.refreshAt, 100);
  assert.equal(first.error, 'offline');
  assert.equal(second.loading, false);
  assert.equal(second.fromDevice, true);
});

test('timetable session rejects mismatched responses and ignores cancelled requests', async () => {
  const session = exports.createTimetableSession();
  let resolve;
  let accepted = 0;
  const current = () => ({ schoolId: 'a', week: '2026-11-09' });
  const load = () => new Promise((done) => { resolve = done; });
  const first = session.fetch('a', '2026-11-09', current, load, () => { accepted++; });
  session.cancel();
  resolve({ schoolId: 'a', weekStart: '2026-11-09' });
  await first.result;
  assert.equal(accepted, 0);
  const second = session.fetch('a', '2026-11-09', current, load, () => { accepted++; });
  resolve({ schoolId: 'b', weekStart: '2026-11-09' });
  await assert.rejects(second.result, /다른 시간표/);
  const third = session.fetch('a', '2026-11-09', current, load, () => { accepted++; });
  resolve({ schoolId: 'a', weekStart: '2026-11-09' });
  await third.result;
  assert.equal(accepted, 1);
});

test('a response for a selection that changed is ignored even without an abort', async () => {
  const session = exports.createTimetableSession();
  let resolve;
  let selected = { schoolId: 'a', week: '2026-11-09' };
  let accepted = 0;
  const first = session.fetch('a', selected.week, () => selected,
    () => new Promise(done => { resolve = done; }), () => { accepted++; });
  selected = { schoolId: 'b', week: '2026-11-09' };
  resolve({ schoolId: 'a', weekStart: '2026-11-09' });
  await first.result;
  assert.equal(accepted, 0);

  selected = { schoolId: 'a', week: '2026-11-09' };
  const second = session.fetch('a', selected.week, () => selected,
    () => new Promise(done => { resolve = done; }), () => { accepted++; });
  selected = { schoolId: 'b', week: '2026-11-16' };
  resolve({ schoolId: 'b', weekStart: '2026-11-16' });
  await second.result;
  assert.equal(accepted, 0, 'a response for the new selection must not be accepted by an old request');
});

test('a failure from an old selection does not replace the current state', async () => {
  let state, reject;
  let failures = 0;
  let selected = { schoolId: 'a', week: '2026-11-09' };
  const session = exports.createTimetableSession(value => { state = value; });
  session.load({
    schoolId: selected.schoolId, week: selected.week, preserve: false, reuseCachedWeek: false, validateClass: false,
    refreshInterval: 100, now: () => 10, storage: () => ({ getItem: () => null, setItem() {} }),
    current: () => selected, fetch: () => new Promise((_, fail) => { reject = fail; }),
    validate() {}, classError: () => false, errorText: error => error.message, onSuccess() {},
    onFailure() { failures++; },
  });
  selected = { schoolId: 'b', week: '2026-11-16' };
  reject(new Error('old request failed'));
  await new Promise(setImmediate);
  assert.equal(state.error, '');
  assert.equal(state.data, null);
  assert.equal(failures, 0);
});

test('deleting an offline copy drops the restored view and ignores writes from already pending fetches', async () => {
  let state, finish;
  const session = exports.createTimetableSession(value => { state = value; });
  const saved = new Map();
  const storage = () => ({ getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) });
  const selection = { schoolId: 'fictional', week: '2026-11-09' };
  const data = { schoolId: selection.schoolId, weekStart: selection.week, sourceWeekVerified: true, stale: false, records: [] };
  session.saveFresh('initial', data, 100, storage, 10);
  session.update({ data, fromDevice: true });
  const options = {
    ...selection, preserve: true, reuseCachedWeek: false, validateClass: false, refreshInterval: 100,
    now: () => 20, storage, current: () => selection, fetch: () => new Promise(resolve => { finish = resolve; }),
    validate() {}, classError: () => false, errorText: error => error.message, onSuccess() {}, onFailure() {},
  };
  assert.equal(exports.offlineTimetablesWereCleared(storage(), 'opensigan-offline-timetable-v2', null), false);
  session.load(options);
  exports.clearOfflineTimetables(storage());
  assert.equal(exports.offlineTimetablesWereCleared(storage(), 'opensigan-offline-timetable-v3', null), true);
  session.forgetOffline();
  assert.equal(state.data, null);
  assert.equal(state.fromDevice, false);
  finish(data);
  await new Promise(setImmediate);
  assert.equal(state.data, data);
  assert.equal(state.loading, false);
  assert.equal(session.restoreOffline(selection.schoolId, selection.week, storage, 20), null);

  session.load(options);
  finish(data);
  await new Promise(setImmediate);
  assert.equal(session.restoreOffline(selection.schoolId, selection.week, storage, 20).schoolId, selection.schoolId);
});

test('offline data is restored only for the matching school and week and stale data is not saved', () => {
  const session = exports.createTimetableSession();
  const values = new Map();
  const storage = () => ({ getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) });
  const fresh = { schoolId: 'a', weekStart: '2026-11-09', sourceWeekVerified: true, records: [], stale: false };
  values.set('opensigan-offline-timetable', JSON.stringify(fresh));
  assert.equal(session.restoreOffline('a', '2026-11-09', storage), null);
  session.saveFresh('unverified', { ...fresh, sourceWeekVerified: undefined }, 100, storage);
  assert.equal(session.restoreOffline('a', '2026-11-09', storage), null);
  session.saveFresh('a-week', fresh, 100, storage);
  assert.equal(session.restoreOffline('a', '2026-11-09', storage).schoolId, 'a');
  assert.equal(session.restoreOffline('b', '2026-11-09', storage), null);
  assert.equal(session.restoreOffline('a', '2026-11-16', storage), null);
  session.saveFresh('b-week', { ...fresh, schoolId: 'b', stale: true }, 100, storage);
  assert.equal(session.restoreOffline('a', '2026-11-09', storage).schoolId, 'a');
  assert.equal(session.cache.get('b-week', 1), undefined);
  const unavailable = () => { throw new Error('storage unavailable'); };
  session.saveFresh('memory', fresh, 100, unavailable);
  assert.equal(session.cache.get('memory', 1).data.schoolId, 'a');
  assert.equal(session.restoreOffline('a', '2026-11-09', unavailable), null);
  const now = Date.now();
  session.saveFresh('second-week', { ...fresh, weekStart: '2026-11-16' }, 100, storage, now);
  assert.equal(session.restoreOffline('a', '2026-11-09', storage, now).weekStart, '2026-11-09');
  assert.equal(session.restoreOffline('a', '2026-11-16', storage, now).weekStart, '2026-11-16');
  assert.equal(session.restoreOffline('a', '2026-11-16', storage, now + 14 * 86_400_000), null);
  exports.clearOfflineTimetables(storage());
  assert.equal(session.restoreOffline('a', '2026-11-16', storage), null);
  values.set('opensigan-offline-timetable-v2', '{broken');
  assert.equal(session.restoreOffline('a', '2026-11-09', storage), null);
  for (const records of [[null], [{ grade: 1, class: 1, date: '2026-11-09', period: 1, subject: 7, teacher: null, isChanged: false }], [{ grade: 1, class: 1, date: '2026-02-30', period: 1, subject: '수학', teacher: null, isChanged: false }]]) {
    values.set('opensigan-offline-timetable-v2', JSON.stringify({ ...fresh, records }));
    assert.equal(session.restoreOffline('a', '2026-11-09', storage), null);
  }
  values.set('opensigan-offline-timetable-v2', JSON.stringify({ ...fresh, fetchedAt: new Date(now).toISOString(), records: [{ grade: 1, class: '1', date: '2026-11-09', period: 1, subject: '수학', teacher: null, isChanged: false }] }));
  assert.equal(session.restoreOffline('a', '2026-11-09', storage).records.length, 1);
});

test('week reuse avoids a request until expiry while manual refresh requests fresh data', async () => {
  let state;
  let now = 10;
  let calls = 0;
  const session = exports.createTimetableSession((value) => { state = value; });
  const data = { schoolId: 'a', weekStart: '2026-11-09', records: [], stale: false };
  const storage = () => ({ setItem() {}, getItem: () => null });
  const options = {
    schoolId: 'a', week: '2026-11-09', preserve: false, reuseCachedWeek: true, validateClass: false,
    refreshInterval: 100, now: () => now, storage, online: () => true,
    current: () => ({ schoolId: 'a', week: '2026-11-09' }),
    fetch: async () => { calls++; return data; }, validate() {}, classError: () => false,
    errorText: String, onSuccess() {}, onFailure() {},
  };
  const flush = () => new Promise(setImmediate);
  session.load(options);
  await flush();
  assert.equal(calls, 1);
  assert.equal(state.data, data);
  session.load(options);
  assert.equal(calls, 1);
  assert.equal(state.refreshAt, 110);
  now = 109;
  session.load({ ...options, preserve: true, reuseCachedWeek: false });
  await flush();
  assert.equal(calls, 2);
  now = 209;
  session.load(options);
  await flush();
  assert.equal(calls, 3);
});

test('server failure restores only the matching saved timetable and recovery replaces it', async () => {
  let state;
  let selected = { schoolId: 'a', week: '2026-11-09' };
  const session = exports.createTimetableSession((value) => { state = value; });
  const saved = { schoolId: 'a', weekStart: selected.week, sourceWeekVerified: true, records: [{ grade: 1, class: 1, date: selected.week, period: 1, subject: 'saved', teacher: null, isChanged: false }], fetchedAt: '2026-11-09T01:00:00Z', stale: false };
  const fresh = { ...saved, records: [{ ...saved.records[0], subject: 'fresh' }] };
  const storage = () => ({ getItem: key => key.endsWith('-v2') ? JSON.stringify(saved) : null, setItem() {} });
  let fail = true;
  const options = {
    schoolId: 'a', week: selected.week, preserve: false, reuseCachedWeek: false, validateClass: false,
    refreshInterval: 100, now: () => Date.parse(saved.fetchedAt) + 1000, storage, online: () => true, current: () => selected,
    fetch: async () => { if (fail) throw new Error('server unavailable'); return fresh; },
    validate() {}, classError: () => false, errorText: (error) => error.message, onSuccess() {}, onFailure() {},
  };
  const flush = () => new Promise(setImmediate);
  session.load(options);
  await flush();
  assert.equal(state.data.records[0].subject, 'saved');
  assert.equal(state.fromDevice, true);
  assert.equal(state.error, 'server unavailable');
  fail = false;
  session.load({ ...options, preserve: true });
  await flush();
  assert.equal(state.data.records[0].subject, 'fresh');
  assert.equal(state.fromDevice, false);
  assert.equal(state.error, '');
  fail = true;
  selected = { schoolId: 'a', week: '2026-11-16' };
  session.load({ ...options, week: selected.week, preserve: true });
  await flush();
  assert.equal(state.data, null);
  assert.equal(state.error, 'server unavailable');
});

test('defers class verification only for an explicitly unavailable week with no saved data', async () => {
  const flush = () => new Promise(resolve => setImmediate(resolve));
  for (const code of ['week_unavailable', 'upstream_unavailable']) {
    let validations = 0;
    const session = exports.createTimetableSession();
    const error = Object.assign(new Error('unavailable'), { code });
    session.load({
      schoolId: 'a', week: '2026-11-09', preserve: false, reuseCachedWeek: false, validateClass: true,
      refreshInterval: 100, now: () => 0, storage: () => ({ getItem: () => null }),
      current: () => ({ schoolId: 'a', week: '2026-11-09' }), fetch: async () => { throw error; },
      validate: () => { validations++; }, classError: () => false, errorText: e => e.message,
      deferValidation: e => e.code === 'week_unavailable', onSuccess() {}, onFailure() {},
    });
    await flush();
    assert.equal(validations, code === 'week_unavailable' ? 0 : 1);
  }
});

test('failed refresh marks the retained timetable as stale', async () => {
  let state;
  const session = exports.createTimetableSession((value) => { state = value; });
  const data = { schoolId: 'a', weekStart: '2026-11-09', records: [], stale: false };
  session.update({ data });
  session.load({
    schoolId: 'a', week: data.weekStart, preserve: true, reuseCachedWeek: false, validateClass: false,
    refreshInterval: 100, now: () => 10, storage: () => ({ getItem: () => null }), online: () => true,
    current: () => ({ schoolId: 'a', week: data.weekStart }), fetch: async () => { throw new Error('failed'); },
    validate() {}, classError: () => false, errorText: (error) => error.message, onSuccess() {}, onFailure() {},
  });
  await new Promise(setImmediate);
  assert.equal(state.data.stale, true);
  assert.equal(state.error, 'failed');
  assert.equal(data.stale, false);
});

for (const outcome of ['failure', 'stale response']) {
  test(`${outcome} invalidates the previously fresh week before reuse`, async () => {
    let state;
    let calls = 0;
    const session = exports.createTimetableSession((value) => { state = value; });
    const fresh = { schoolId: 'a', weekStart: '2026-11-09', records: [], stale: false };
    const storage = () => ({ getItem: () => null, setItem() {} });
    const options = {
      schoolId: 'a', week: fresh.weekStart, preserve: false, reuseCachedWeek: true, validateClass: false,
      refreshInterval: 100, now: () => 10, storage,
      current: () => ({ schoolId: 'a', week: fresh.weekStart }),
      fetch: async () => {
        calls++;
        if (calls === 2 && outcome === 'failure') throw new Error('server failed');
        if (calls === 2) return { ...fresh, stale: true };
        return fresh;
      },
      validate() {}, classError: () => false, errorText: (error) => error.message, onSuccess() {}, onFailure() {},
    };
    const flush = () => new Promise(setImmediate);
    session.load(options);
    await flush();
    session.load({ ...options, preserve: true, reuseCachedWeek: false });
    await flush();
    assert.equal(state.data.stale, true);
    session.load(options);
    await flush();
    assert.equal(calls, 3);
    assert.equal(state.data.stale, false);
    assert.equal(state.error, '');
  });
}
