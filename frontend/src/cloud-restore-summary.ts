import type { DisplaySettings } from './personalization';
import type { LessonTimes, WeekdayLessonTimes } from './lesson-times';

type Snapshot = { display: DisplaySettings; times: LessonTimes; weekdays: WeekdayLessonTimes; classDisplay: DisplaySettings | null };
const labels: Record<keyof DisplaySettings, string> = {
  colorMode: '과목 색상 방식', endedLessonMode: '끝난 수업 표시', dimOtherDays: '다른 요일 흐리게',
  showDates: '날짜 표시', showChangeHighlights: '변경 수업 강조', showChangeBadges: '변동 배지',
  showCellBorders: '칸 테두리', density: '표시 밀도', subjectColors: '과목 색상',
  subjectAliases: '과목 별칭', teacherAliases: '교사 별칭', teacherPrefix: '교사 이름 접두어',
  teacherSuffix: '교사 이름 접미어', showTeachers: '교사 이름 표시',
};
type Change = { name: string; action: '추가' | '변경' | '삭제' };

export function summarizeCloudRestore(before: Snapshot, after: Snapshot) {
  function change(group: Change[], name: string, old: unknown, next: unknown) {
    if (old === next) return;
    group.push({ name, action: next === undefined ? '삭제' : old === undefined ? '추가' : '변경' });
  }
  function keys(old: object, next: object) {
    return [...new Set([...Object.keys(old), ...Object.keys(next)])].sort();
  }
  function display(old: Partial<DisplaySettings>, next: Partial<DisplaySettings>) {
    const result: Change[] = [];
    for (const key of Object.keys(labels) as (keyof DisplaySettings)[]) {
      if (key === 'subjectColors' || key === 'subjectAliases' || key === 'teacherAliases') {
        const a = old[key] ?? {}, b = next[key] ?? {};
        for (const name of keys(a, b)) change(result, `${labels[key]} · ${name}`,
          Object.hasOwn(a, name) ? a[name] : undefined, Object.hasOwn(b, name) ? b[name] : undefined);
      } else change(result, labels[key], old[key], next[key]);
    }
    return result;
  }
  const times: Change[] = [];
  function compareTimes(a: LessonTimes, b: LessonTimes, prefix = '') {
    const value = (entry: LessonTimes[number] | undefined) => entry && `${entry.start}–${entry.end}`;
    for (const key of keys(a, b)) change(times, `${prefix}${key}교시`, value(a[Number(key)]), value(b[Number(key)]));
  }
  compareTimes(before.times, after.times);
  for (const day of keys(before.weekdays, after.weekdays)) {
    compareTimes(before.weekdays[Number(day)] ?? {}, after.weekdays[Number(day)] ?? {}, `${['', '월', '화', '수', '목', '금', '토', '일'][Number(day)] ?? day}요일 `);
  }
  const classChanges = before.classDisplay && after.classDisplay ? display(before.classDisplay, after.classDisplay) : [];
  if (Boolean(before.classDisplay) !== Boolean(after.classDisplay)) {
    change(classChanges, '학급별 표시 설정', before.classDisplay ?? undefined, after.classDisplay ?? undefined);
  }
  return [
    { name: '학교 표시 설정', changes: display(before.display, after.display) },
    { name: '교시 시각', changes: times },
    { name: '학급 재정의', changes: classChanges },
  ].filter(group => group.changes.length > 0);
}
