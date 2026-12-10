import type { TimetableResponse } from './api';

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function isTimetableRecord(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.grade === 'number' && Number.isInteger(item.grade) && item.grade >= 0 &&
    (typeof item.class === 'string' || (typeof item.class === 'number' && Number.isInteger(item.class))) &&
    isCalendarDate(item.date) &&
    typeof item.period === 'number' && Number.isInteger(item.period) && item.period > 0 &&
    typeof item.subject === 'string' && (item.teacher === null || typeof item.teacher === 'string') && typeof item.isChanged === 'boolean';
}

export function createTimetableCache(limit = 4) {
  const weeks = new Map<string, { data: TimetableResponse; expires: number }>();
  return {
    get(key: string, now: number) {
      const cached = weeks.get(key);
      if (cached && cached.expires > now) return cached;
      weeks.delete(key);
      return undefined;
    },
    put(key: string, data: TimetableResponse, expires: number) {
      weeks.delete(key);
      weeks.set(key, { data, expires });
      if (weeks.size > limit) weeks.delete(weeks.keys().next().value!);
    },
    invalidate(key: string) { weeks.delete(key); },
  };
}

export type TimetableSessionState = { data: TimetableResponse | null; fromDevice: boolean; loading: boolean; error: string; refreshAt: number };
type TimetableLoad = {
  schoolId: string | undefined; week: string; preserve: boolean; reuseCachedWeek: boolean; validateClass: boolean;
  refreshInterval: number; now: () => number; storage: () => Storage;
  current: () => { schoolId: string | undefined; week: string };
  fetch: (schoolId: string, week: string, signal: AbortSignal) => Promise<TimetableResponse>;
  validate: () => void; classError: () => boolean; errorText: (error: unknown) => string;
  onSuccess: (data: TimetableResponse) => void; onFailure: () => void;
};

export function createTimetableSession(onChange: (state: TimetableSessionState) => void = () => {}) {
  const cache = createTimetableCache();
  let request: AbortController | undefined;
  let state: TimetableSessionState = { data: null, fromDevice: false, loading: false, error: '', refreshAt: 0 };
  const session = {
    cache,
    update(change: Partial<TimetableSessionState>) {
      state = { ...state, ...change };
      onChange({ ...state });
    },
    saveFresh(key: string, data: TimetableResponse, expires: number, storage: () => Storage) {
      if (data.stale) return;
      if (data.sourceWeekVerified === true) {
        try { storage().setItem('opensigan-offline-timetable-v2', JSON.stringify(data)); } catch { /* Memory cache still works without storage. */ }
      }
      cache.put(key, data, expires);
    },
    restoreOffline(schoolId: string, week: string, storage: () => Storage): TimetableResponse | null {
      try {
        const saved = JSON.parse(storage().getItem('opensigan-offline-timetable-v2') || 'null') as TimetableResponse | null;
        return saved && saved.sourceWeekVerified === true && saved.schoolId === schoolId && saved.weekStart === week && Array.isArray(saved.records) && saved.records.every(isTimetableRecord) ? saved : null;
      } catch { return null; }
    },
    cancel() { request?.abort(); },
    begin() {
      request?.abort();
      request = new AbortController();
      return request;
    },
    fetch(schoolId: string, week: string, current: () => { schoolId: string | undefined; week: string }, load: (schoolId: string, week: string, signal: AbortSignal) => Promise<TimetableResponse>, accept: (data: TimetableResponse) => void) {
      const controller = session.begin();
      const result = load(schoolId, week, controller.signal).then((data) => {
        if (controller.signal.aborted) return;
        const selected = current();
        if (selected.schoolId !== schoolId || selected.week !== week) return;
        if (data.schoolId !== schoolId || data.weekStart !== week) throw new Error('선택한 학교·주차와 다른 시간표가 도착했어요.');
        accept(data);
      });
      return { controller, result };
    },
    load(options: TimetableLoad) {
      session.cancel();
      session.update({ ...(options.preserve ? {} : { data: null, fromDevice: false }), error: '', loading: false });
      if (!options.schoolId) return;
      const key = options.schoolId + '\u0000' + options.week;
      if (options.reuseCachedWeek) {
        const cached = cache.get(key, options.now());
        if (cached) {
          session.update({ data: cached.data, fromDevice: false });
          if (options.validateClass) options.validate();
          if (options.current().schoolId !== cached.data.schoolId || options.classError()) return;
          session.update({ refreshAt: cached.expires });
          return;
        }
      }
      session.update({ refreshAt: options.now() + options.refreshInterval });
      const { controller, result } = session.fetch(options.schoolId, options.week, options.current, options.fetch, (data) => {
        if (data.stale) cache.invalidate(key);
        session.update({ data, fromDevice: false });
        if (options.validateClass) options.validate();
        if (controller.signal.aborted || options.classError()) return;
        options.onSuccess(data);
        session.saveFresh(key, data, options.now() + options.refreshInterval, options.storage);
      });
      session.update({ loading: true });
      void result.catch((error) => {
        if (controller.signal.aborted) return;
        const selected = options.current();
        if (selected.schoolId !== options.schoolId || selected.week !== options.week) return;
        cache.invalidate(key);
        if (state.data && state.data.schoolId === selected.schoolId && state.data.weekStart === selected.week) {
          session.update({ data: { ...state.data, stale: true } });
        } else {
          const saved = selected.schoolId && session.restoreOffline(selected.schoolId, selected.week, options.storage);
          session.update({ data: saved || null, fromDevice: !!saved });
        }
        if (options.validateClass) options.validate();
        if (controller.signal.aborted) return;
        session.update({ error: options.errorText(error) });
        options.onFailure();
      }).finally(() => { if (!controller.signal.aborted) session.update({ loading: false }); });
    },
  };
  return session;
}
