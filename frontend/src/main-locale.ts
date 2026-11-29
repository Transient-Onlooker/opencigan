import { writable } from 'svelte/store';
import { readLocale, saveLocale, type Locale } from './locale';

export const mainLocale = writable<Locale>('ko');

export function setMainLocale(locale: Locale): void {
  mainLocale.set(locale);
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  try { if (typeof window !== 'undefined') saveLocale(window.localStorage, locale); } catch { /* Storage may be unavailable. */ }
}

export function restoreMainLocale(): void {
  try { if (typeof window !== 'undefined') setMainLocale(readLocale(window.localStorage)); } catch { setMainLocale('ko'); }
}

export function mealTypeLabel(type: string, locale: Locale): string {
  const names: Record<string, string> = { '\uC870\uC2DD': 'Breakfast', '\uC911\uC2DD': 'Lunch', '\uC11D\uC2DD': 'Dinner' };
  return locale === 'en' ? (names[type] ?? type) : type;
}
