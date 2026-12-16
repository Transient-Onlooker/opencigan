import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeCloudRestore } from '../src/cloud-restore-summary.ts';

test('restore summary ignores property order and groups removals, times and class changes', () => {
  const display = { showTeachers: true, subjectAliases: { Math: 'Maths', English: 'Eng' } };
  const snapshot = { display, times: {}, weekdays: {}, classDisplay: display };
  assert.deepEqual(summarizeCloudRestore(snapshot, {
    ...snapshot, display: { showTeachers: true, subjectAliases: { English: 'Eng', Math: 'Maths' } },
  }), []);
  const after = {
    display: { ...display, subjectAliases: { English: 'Eng' } },
    times: { 1: { start: '09:00', end: '09:50' } }, weekdays: {},
    classDisplay: { ...display, showTeachers: false },
  };
  assert.deepEqual(summarizeCloudRestore(snapshot, after), [
    { name: '학교 표시 설정', changes: [{ name: '과목 별칭 · Math', action: '삭제' }] },
    { name: '교시 시각', changes: [{ name: '1교시', action: '추가' }] },
    { name: '학급 재정의', changes: [{ name: '교사 이름 표시', action: '변경' }] },
  ]);
  assert.deepEqual(summarizeCloudRestore(snapshot, { ...snapshot, classDisplay: null }), [
    { name: '학급 재정의', changes: [{ name: '학급별 표시 설정', action: '삭제' }] },
  ]);
});
