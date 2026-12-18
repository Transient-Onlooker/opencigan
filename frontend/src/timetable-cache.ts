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

const offlineKey = 'opensigan-offline-timetable-v3';
const legacyOfflineKey = 'opensigan-offline-timetable-v2';
const offlineLimit = 4;
const offlineLifetime = 14 * 24 * 60 * 60 * 1000;
type OfflineEntry = { data: TimetableResponse; savedAt: number };

function validOffline(data: TimetableResponse | null | undefined): data is TimetableResponse {
  if (!data || data.sourceWeekVerified !== true || data.stale !== false
    || typeof data.schoolId !== 'string' || !data.schoolId || !isCalendarDate(data.weekStart)
    || !Array.isArray(data.records)) return false;
  const end = new Date(Date.parse(data.weekStart) + 7 * 86_400_000).toISOString().slice(0, 10);
  return data.records.every(record => isTimetableRecord(record) && record.date >= data.weekStart && record.date < end);
}

function readOffline(storage: Storage, now: number): OfflineEntry[] {
  const raw = JSON.parse(storage.getItem(offlineKey) || 'null');
  if (Array.isArray(raw)) return raw.slice(0, offlineLimit).filter(entry =>
    typeof entry?.savedAt === 'number' && entry.savedAt <= now && entry.savedAt > now - offlineLifetime
      && validOffline(entry.data));
  const legacy = JSON.parse(storage.getItem(legacyOfflineKey) || 'null');
  const savedAt = Date.parse(legacy?.fetchedAt);
  return validOffline(legacy) && savedAt <= now && savedAt > now - offlineLifetime ? [{ data: legacy, savedAt }] : [];
}

export function clearOfflineTimetables(storage: Storage) {
  storage.removeItem(legacyOfflineKey);
  storage.removeItem(offlineKey);
}

export function offlineTimetablesWereCleared(storage: Storage, key: string | null, value: string | null) {
  if (value !== null) return false;
  if (key === offlineKey || key === null) return true;
  // A normal migration writes v3 before removing the legacy copy.
  return key === legacyOfflineKey && storage.getItem(offlineKey) === null;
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
  deferValidation?: (error: unknown) => boolean;
  onSuccess: (data: TimetableResponse) => void; onFailure: () => void;
};

export function createTimetableSession(onChange: (state: TimetableSessionState) => void = () => {}) {
  const cache = createTimetableCache();
  let request: AbortController | undefined;
  let offlineGeneration = 0;
  let state: TimetableSessionState = { data: null, fromDevice: false, loading: false, error: '', refreshAt: 0 };
  const session = {
    cache,
    update(change: Partial<TimetableSessionState>) {
      state = { ...state, ...change };
      onChange({ ...state });
    },
    saveFresh(key: string, data: TimetableResponse, expires: number, storage?: () => Storage, now = Date.now()) {
      if (data.stale) return;
      if (storage && validOffline(data)) {
        try {
          const device = storage();
          let existing: OfflineEntry[] = [];
          try { existing = readOffline(device, now); } catch { /* Replace corrupt local data. */ }
          const other = existing.filter(({ data: old }) => old.schoolId !== data.schoolId || old.weekStart !== data.weekStart);
          device.setItem(offlineKey, JSON.stringify([{ data, savedAt: now }, ...other].slice(0, offlineLimit)));
          device.removeItem(legacyOfflineKey);
        } catch { /* Memory cache still works without storage. */ }
      }
      cache.put(key, data, expires);
    },
    forgetOffline() {
      offlineGeneration++;
      if (state.fromDevice) session.update({ data: null, fromDevice: false });
    },
    restoreOffline(schoolId: string, week: string, storage: () => Storage, now = Date.now()): TimetableResponse | null {
      try {
        return readOffline(storage(), now).find(({ data }) => data.schoolId === schoolId && data.weekStart === week)?.data ?? null;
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
      const startedGeneration = offlineGeneration;
      const { controller, result } = session.fetch(options.schoolId, options.week, options.current, options.fetch, (data) => {
        if (data.stale) cache.invalidate(key);
        session.update({ data, fromDevice: false });
        if (options.validateClass) options.validate();
        if (controller.signal.aborted || options.classError()) return;
        options.onSuccess(data);
        const now = options.now();
        session.saveFresh(key, data, now + options.refreshInterval,
          startedGeneration === offlineGeneration ? options.storage : undefined, now);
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
          const saved = selected.schoolId && session.restoreOffline(selected.schoolId, selected.week, options.storage, options.now());
          session.update({ data: saved || null, fromDevice: !!saved });
        }
        if (options.validateClass && !(state.data === null && options.deferValidation?.(error))) options.validate();
        if (controller.signal.aborted) return;
        session.update({ error: options.errorText(error) });
        options.onFailure();
      }).finally(() => { if (!controller.signal.aborted) session.update({ loading: false }); });
    },
  };
  return session;
}
