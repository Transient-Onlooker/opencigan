export type Locale = 'ko' | 'en';
const key = 'opensigan-locale';

export function readLocale(storage: Storage): Locale {
  try { return storage.getItem(key) === 'en' ? 'en' : 'ko'; }
  catch { return 'ko'; }
}

export function saveLocale(storage: Storage, locale: Locale): void {
  try { storage.setItem(key, locale); } catch { /* Language remains usable for this page. */ }
}
