export type ColorMode = 'none' | 'auto' | 'custom';

export interface DisplaySettings {
  colorMode: ColorMode;
  endedLessonMode: 'dim' | 'hide' | 'normal';
  dimOtherDays: boolean;
  showDates: boolean;
  showChangeHighlights: boolean;
  showChangeBadges: boolean;
  showCellBorders: boolean;
  density: 'compact' | 'normal' | 'relaxed';
  subjectColors: Record<string, string>;
  subjectAliases: Record<string, string>;
  teacherAliases: Record<string, string>;
  teacherPrefix: string;
  teacherSuffix: string;
  showTeachers: boolean;
}

export function classDisplayStorageKey(schoolId: string, grade: number, classroom: number): string {
  return `${classDisplayStoragePrefix(schoolId)}${grade}:${classroom}`;
}

export function classDisplayStoragePrefix(schoolId: string): string {
  return `opensigan-class-display:${schoolId}:`;
}

export function createClassDisplayPreferences(storage: () => Storage) {
  const drafts = new Map<string, DisplaySettings | null>();
  const unsaved = new Set<string>();
  return {
    read(key: string, fallback: DisplaySettings) {
      let saved = drafts.get(key);
      if (!unsaved.has(key)) {
        try {
          const raw = storage().getItem(key);
          saved = raw ? parseDisplaySettings(JSON.parse(raw)) : null;
          drafts.set(key, saved);
        } catch { saved = drafts.get(key) ?? null; /* Keep the last known preference when storage cannot be read. */ }
      }
      return { enabled: saved !== null, settings: saved ?? fallback };
    },
    set(key: string, settings: DisplaySettings | null) {
      drafts.set(key, settings);
      try {
        if (settings) storage().setItem(key, JSON.stringify(settings));
        else storage().removeItem(key);
        unsaved.delete(key);
      } catch { unsaved.add(key); /* Keep changes in memory when storage is unavailable. */ }
    },
    syncFromStorage(key: string) {
      const current = drafts.get(key) ?? null;
      if (unsaved.has(key)) return { enabled: current !== null, settings: current };
      try {
        const raw = storage().getItem(key);
        const settings = raw ? parseDisplaySettings(JSON.parse(raw)) : null;
        drafts.set(key, settings);
        return { enabled: settings !== null, settings };
      } catch {
        return { enabled: current !== null, settings: current };
      }
    },
    restore(key: string, settings: DisplaySettings) {
      storage().setItem(key, JSON.stringify(settings));
      drafts.set(key, settings);
      unsaved.delete(key);
    },
    markRestored(key: string, settings: DisplaySettings | null) {
      drafts.set(key, settings);
      unsaved.delete(key);
    },
  };
}

export function createSchoolDisplayPreferences(storage: () => Storage) {
  const unsaved = new Map<string, DisplaySettings>();
  const keyFor = (schoolId: string) => `opensigan-display:${schoolId}`;
  return {
    read(schoolId: string, fallback: DisplaySettings) {
      const pending = unsaved.get(schoolId);
      if (pending) return pending;
      try {
        const raw = storage().getItem(keyFor(schoolId));
        return raw ? parseDisplaySettings(JSON.parse(raw)) : defaultDisplaySettings();
      } catch { return fallback; }
    },
    set(schoolId: string, settings: DisplaySettings) {
      try {
        storage().setItem(keyFor(schoolId), JSON.stringify(settings));
        unsaved.delete(schoolId);
      } catch { unsaved.set(schoolId, settings); }
    },
    markSaved(schoolId: string) {
      unsaved.delete(schoolId);
    },
    syncFromStorage(schoolId: string, fallback: DisplaySettings) {
      const pending = unsaved.get(schoolId);
      if (pending) return pending;
      try {
        const raw = storage().getItem(keyFor(schoolId));
        return raw ? parseDisplaySettings(JSON.parse(raw)) : defaultDisplaySettings();
      } catch { return fallback; }
    },
  };
}

export function defaultDisplaySettings(): DisplaySettings {
  return { colorMode: 'none', endedLessonMode: 'dim', dimOtherDays: false, showDates: true, showChangeHighlights: true, showChangeBadges: true, showCellBorders: true, density: 'normal', subjectColors: {}, subjectAliases: {}, teacherAliases: {}, teacherPrefix: '', teacherSuffix: '', showTeachers: true };
}

function textMap(value: unknown, maxLength: number): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, 250)
    .filter(([key, item]) => key.length <= 100 && typeof item === 'string' && item.length <= maxLength && item.trim())
    .map(([key, item]) => [key, (item as string).trim()]));
}

export function parseDisplaySettings(value: unknown): DisplaySettings {
  const defaults = defaultDisplaySettings();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  const saved = value as Partial<DisplaySettings>;
  const colors = textMap(saved.subjectColors, 7);
  return {
    colorMode: saved.colorMode === 'auto' || saved.colorMode === 'custom' ? saved.colorMode : 'none',
    endedLessonMode: saved.endedLessonMode === 'hide' || saved.endedLessonMode === 'normal' ? saved.endedLessonMode : 'dim',
    dimOtherDays: saved.dimOtherDays === true,
    showDates: typeof saved.showDates === 'boolean' ? saved.showDates : defaults.showDates,
    showChangeHighlights: typeof saved.showChangeHighlights === 'boolean' ? saved.showChangeHighlights : defaults.showChangeHighlights,
    showChangeBadges: typeof saved.showChangeBadges === 'boolean' ? saved.showChangeBadges : defaults.showChangeBadges,
    showCellBorders: typeof saved.showCellBorders === 'boolean' ? saved.showCellBorders : defaults.showCellBorders,
    density: saved.density === 'compact' || saved.density === 'relaxed' ? saved.density : 'normal',
    subjectColors: Object.fromEntries(Object.entries(colors).filter(([, color]) => /^#[0-9a-fA-F]{6}$/.test(color))),
    subjectAliases: textMap(saved.subjectAliases, 60),
    teacherAliases: textMap(saved.teacherAliases, 60),
    teacherPrefix: typeof saved.teacherPrefix === 'string' ? saved.teacherPrefix.slice(0, 30) : '',
    teacherSuffix: typeof saved.teacherSuffix === 'string' ? saved.teacherSuffix.slice(0, 30) : '',
    showTeachers: saved.showTeachers !== false,
  };
}

export function displaySubject(subject: string | null | undefined, settings: DisplaySettings) {
  if (!subject) return '수업 정보 없음';
  return settings.subjectAliases[subject]?.trim() || subject;
}

export function displayTeacher(teacher: string | null | undefined, settings: DisplaySettings) {
  if (!teacher) return '교사 정보 없음';
  return `${settings.teacherPrefix}${settings.teacherAliases[teacher]?.trim() || teacher}${settings.teacherSuffix}`;
}

const palette = ['#DCEBFD', '#E3F1E5', '#FCE7DA', '#F1E6FD', '#F8E8EF', '#E1F1F1', '#F1EEDA', '#E5EAF2', '#FCEAC8', '#E9E3E3'];

export function subjectColor(subject: string | null | undefined, settings: DisplaySettings): string | undefined {
  if (!subject || settings.colorMode === 'none') return undefined;
  if (settings.colorMode === 'custom') {
    const color = settings.subjectColors[subject];
    return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : undefined;
  }
  let hash = 0;
  for (const letter of subject) hash = (Math.imul(hash, 31) + letter.codePointAt(0)!) | 0;
  return palette[(hash >>> 0) % palette.length];
}

export function subjectTextColor(color: string): string {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16));
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness >= 145 ? '#111111' : '#ffffff';
}
