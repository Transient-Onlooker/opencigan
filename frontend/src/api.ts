import { apiError } from './api-error';
import { isCalendarDate, isTimetableRecord } from './timetable-cache';

export interface School { id: string; name: string; region: string }
export interface NeisSchool { id: string; name: string; region: string | null; address: string | null }
export interface TimetableRecord { grade: number; class: number | string; date: string; period: number; subject: string; teacher: string | null; isChanged: boolean }
export interface TimetableResponse { schoolId: string; weekStart: string; sourceWeekVerified?: boolean; records: TimetableRecord[]; sourceUpdatedAt: string | null; fetchedAt: string; stale: boolean; sourceLessonStarts?: Record<string, string> }
export interface Meal { date: string; type: string; dishes: string[]; calories?: string | null; nutrition?: string | null; origin?: string | null }
export interface MealsResponse { meals: Meal[]; stale: boolean }
export interface HistoryLesson { subject: string; teacher: string | null }
export interface TimetableChange { observedAt: string; grade: number; class: number | string; date: string; period: number; type: string; before: HistoryLesson | null; after: HistoryLesson | null }
export interface TimetableHistoryResponse { changes: TimetableChange[]; nextCursor: string | null }

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
export const apiNotConfigured = !base && location.hostname.endsWith('.github.io');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const lesson = (value: unknown) => object(value) && typeof value.subject === 'string' && (value.teacher === null || typeof value.teacher === 'string');
const classValue = (value: unknown) => typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));
function validItem(collection: 'schools' | 'records' | 'meals' | 'changes', item: unknown, neis: boolean): boolean {
  if (!object(item)) return false;
  if (collection === 'schools') return typeof item.id === 'string' && typeof item.name === 'string' &&
    (typeof item.region === 'string' || (neis && item.region === null)) &&
    (!neis || typeof item.address === 'string' || item.address === null);
  if (collection === 'meals') return isCalendarDate(item.date) && typeof item.type === 'string' && Array.isArray(item.dishes) && item.dishes.every((dish: unknown) => typeof dish === 'string') &&
    ['calories', 'nutrition', 'origin'].every((key) => item[key] === undefined || item[key] === null || typeof item[key] === 'string');
  if (collection === 'records') return isTimetableRecord(item);
  if (typeof item.grade !== 'number' || !Number.isInteger(item.grade) || !classValue(item.class) ||
      !isCalendarDate(item.date) || typeof item.period !== 'number' || !Number.isInteger(item.period) || item.period < 1) return false;
  return typeof item.observedAt === 'string' && ['added', 'changed', 'deleted'].includes(String(item.type)) &&
    (item.before === null || lesson(item.before)) && (item.after === null || lesson(item.after));
}
async function get<T>(path: string, collection: 'schools' | 'records' | 'meals' | 'changes', signal?: AbortSignal): Promise<T> {
  if (apiNotConfigured) throw new Error('API 서버 주소가 설정되지 않았어요. 빌드 시 VITE_API_BASE_URL을 지정해 주세요.');
  const timeout = AbortSignal.timeout(path.startsWith('/api/v1/timetable?') || path.startsWith('/api/v1/schools?') ? 45_000 : 15_000);
  try {
    const response = await fetch(`${base}${path}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw await apiError(response);
    }
    try {
      const value: unknown = await response.json();
      if (!object(value) || !Array.isArray(value[collection]) || !value[collection].every((item: unknown) => validItem(collection, item, path.startsWith('/api/v1/neis/schools?')))) {
        throw new Error('서버 응답을 읽을 수 없어요. 잠시 후 다시 시도해 주세요.');
      }
      return value as T;
    } catch (error) {
      if (error instanceof SyntaxError && !signal?.aborted && !timeout.aborted) {
        throw new Error('서버 응답을 읽을 수 없어요. 잠시 후 다시 시도해 주세요.');
      }
      throw error;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) throw new Error('서버 응답이 늦어요. 잠시 후 다시 시도해 주세요.');
    if (error instanceof TypeError) throw new Error('서버에 연결할 수 없어요. 네트워크 연결을 확인하고 다시 시도해 주세요.');
    throw error;
  }
}
export const searchSchools = (q: string, signal?: AbortSignal) => get<{ schools: School[]; stale: boolean }>(`/api/v1/schools?q=${encodeURIComponent(q)}`, 'schools', signal);
export const searchNeisSchools = (q: string, signal?: AbortSignal) => get<{ schools: NeisSchool[]; stale: boolean }>(`/api/v1/neis/schools?q=${encodeURIComponent(q)}`, 'schools', signal);
export const getTimetable = (school: string, week: string, signal?: AbortSignal) => get<TimetableResponse>(`/api/v1/timetable?school=${encodeURIComponent(school)}&week=${encodeURIComponent(week)}`, 'records', signal);
export type SubscriptionMode = 'summary' | 'periods' | 'timed';
export const timetableSubscriptionUrl = (school: string, grade: number, classroom: number, mode: SubscriptionMode = 'periods', times: import('./lesson-times').LessonTimes = {}, weekdays: import('./lesson-times').WeekdayLessonTimes = {}) => {
  const encodeTimes = (entries: import('./lesson-times').LessonTimes, day = '') => Object.entries(entries)
    .filter(([, value]) => value.start && value.end)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([period, value]) => `${day}${period}:${value.start.replace(':', '')}-${value.end.replace(':', '')}`);
  const encodedTimes = encodeTimes(times).join(',');
  const encodedWeekdays = Object.entries(weekdays).sort(([a], [b]) => Number(a) - Number(b))
    .flatMap(([day, entries]) => encodeTimes(entries, `${day}.`)).join(',');
  return new URL(`${base}/api/v1/timetable.ics?school=${encodeURIComponent(school)}&grade=${grade}&class=${classroom}&weeks=2${mode === 'summary' ? '&mode=summary' : mode === 'timed' ? '&mode=timed' + (encodedTimes ? '&times=' + encodeURIComponent(encodedTimes) : '') + (encodedWeekdays ? '&weekday_times=' + encodeURIComponent(encodedWeekdays) : '') : ''}`, location.origin).href;
};
export const getMeals = (school: string, from: string, to: string, signal?: AbortSignal) => get<MealsResponse>(`/api/v1/meals?school=${encodeURIComponent(school)}&from=${from}&to=${to}`, 'meals', signal);
export const getTimetableHistory = (school: string, week: string, cursor?: string | null, signal?: AbortSignal) => get<TimetableHistoryResponse>(`/api/v1/timetable/history?school=${encodeURIComponent(school)}&week=${encodeURIComponent(week)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 'changes', signal);
