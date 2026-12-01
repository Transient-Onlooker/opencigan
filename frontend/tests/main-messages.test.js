import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/main-messages.ts', import.meta.url), 'utf8');
const exports = {};
runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });
const { localizeStatus } = exports;

test('localizes fixed school search and meal connection statuses', () => {
  assert.equal(localizeStatus('검색 중…', 'en'), 'Searching…');
  assert.equal(localizeStatus('같은 이름의 학교가 여러 곳이에요. 주소만 확인해 주세요.', 'en'), 'Several schools have the same name. Check the address to choose the right one.');
});

test('localizes calendar date validation without changing the Korean original', () => {
  assert.equal(localizeStatus('선택한 주의 날짜를 입력해 주세요.', 'en'), 'Enter a date in the selected week.');
  assert.equal(localizeStatus('1900년 이후의 올바른 날짜를 선택해 주세요.', 'en'), 'Choose a valid date on or after January 1, 1900.');
  assert.equal(localizeStatus('선택한 주의 날짜를 입력해 주세요.', 'ko'), '선택한 주의 날짜를 입력해 주세요.');
});

test('localizes settings restore and period-time warnings without losing Korean', () => {
  assert.equal(localizeStatus('1교시 시작과 종료 시각을 모두 입력해 주세요.', 'en'), 'Enter both start and end times for period 1.');
  assert.equal(localizeStatus('화요일 2교시 종료 시각은 시작 시각보다 늦어야 해요.', 'en'), 'Tuesday: The end time for period 2 must be later than its start time.');
  assert.equal(localizeStatus('금요일 2교시와 3교시 시각이 겹치거나 순서가 맞지 않아요.', 'en'), 'Friday: Periods 2 and 3 overlap or are out of order.');
  assert.equal(localizeStatus('1교시 시작과 종료 시각을 모두 입력해 주세요.', 'ko'), '1교시 시작과 종료 시각을 모두 입력해 주세요.');
  assert.equal(localizeStatus('학교가 변경되어 설정을 적용하지 않았어요.', 'en'), 'Settings were not applied because the school changed.');
  assert.equal(localizeStatus('현재 학급의 표시 설정을 복원했어요.', 'en'), 'Display settings for this class have been restored.');
  assert.equal(localizeStatus('각 교시의 시작·종료 시각을 모두 입력하고, 시간 순서와 겹침 여부를 확인해 주세요.', 'en'), 'Enter start and end times for each period and check their order and overlaps.');
  assert.equal(localizeStatus('교시 시각을 초기화했어요.', 'ko'), '교시 시각을 초기화했어요.');
});

test('localizes personal data export success and failure messages', () => {
  const success = '기존 개인 데이터 다운로드를 시작했어요.';
  const failure = '개인 데이터를 읽거나 저장하지 못했어요. 브라우저 저장소를 확인해 주세요.';
  assert.equal(localizeStatus(success, 'ko'), success);
  assert.equal(localizeStatus(success, 'en'), 'Download of existing personal data started.');
  assert.equal(localizeStatus(failure, 'ko'), failure);
  assert.equal(localizeStatus(failure, 'en'), 'Could not read or save personal data. Check your browser storage.');
});

test('localizes refresh and sharing results without changing Korean', () => {
  assert.equal(localizeStatus('새로고침 완료', 'en'), 'Refresh complete');
  assert.equal(localizeStatus('서버에 연결했어요. 저장된 시간표를 표시 중이에요.', 'en'), 'Connected to the server. Showing the saved timetable.');
  assert.equal(localizeStatus('학급 링크를 복사했어요.', 'en'), 'Class link copied.');
  assert.equal(localizeStatus('구독 링크를 복사했어요. 캘린더 앱에 URL로 추가하세요.', 'en'), 'Subscription link copied. Add it to your calendar app as a URL.');
  assert.equal(localizeStatus('새로고침 완료', 'ko'), '새로고침 완료');
  assert.equal(localizeStatus('PDF 파일을 만드는 중…', 'en'), 'Creating PDF file…');
  assert.equal(localizeStatus('공유를 취소했어요.', 'en'), 'Sharing cancelled.');
  assert.equal(localizeStatus('공유하지 못해 PNG 다운로드를 시작했어요.', 'en'), 'Could not share the image. PNG download started.');
});

test('preserves retry seconds while localizing recovery guidance', () => {
  assert.equal(
    localizeStatus('서버 응답이 늦어요. 37초 후 다시 시도해 주세요.', 'en'),
    'The server is taking too long to respond. Please try again in 37 seconds.',
  );
});

test('preserves dynamic school names and cached result timestamps', () => {
  assert.equal(
    localizeStatus('급식도 서울 샘플중학교로 연결했어요.', 'en'),
    'Connected meal information to 서울 샘플중학교.',
  );
  assert.equal(
    localizeStatus('서버에 연결할 수 없어요. 네트워크 연결을 확인하고 다시 시도해 주세요. 이 기기에 저장된 검색 결과(2026. 11. 29. 오전 10:15:00)예요. 최신 정보가 아닐 수 있습니다.', 'en'),
    'Could not connect to the server. Check your network connection and try again. Saved search results on this device (2026. 11. 29. 오전 10:15:00). They may not be up to date.',
  );
});

test('returns Korean and unknown messages unchanged', () => {
  const original = '학교 이름을 두 글자 이상 입력해 주세요.';
  assert.equal(localizeStatus(original, 'ko'), original);
  assert.equal(localizeStatus('새 기능에서 전달된 상태 문구입니다.', 'en'), '새 기능에서 전달된 상태 문구입니다.');
});

test('localizes shared link recovery without changing school names or class numbers', () => {
  const value = '공유 링크의 2학년 3반은 선택한 주의 시간표에 없어요. 기존 봄빛고등학교 1학년 4반을 유지했어요.';
  assert.equal(localizeStatus(value, 'en'), "The shared Grade 2, Class 3 is not in the selected week's timetable. Kept 봄빛고등학교, Grade 1, Class 4.");
  assert.equal(localizeStatus(value, 'ko'), value);
  assert.equal(localizeStatus('공유 링크의 필수 정보가 빠졌거나 중복됐어요. 학교와 학급을 직접 선택해 주세요.', 'en'), 'The shared link has missing or duplicate fields. Select a school and class.');
  assert.equal(localizeStatus('시간표 데이터가 없어 공유 링크의 학년·반을 확인하지 못했어요. 시간표에서 확인할 수 있는 학급을 선택해 주세요.', 'en'), 'Could not verify the shared grade and class because timetable data is unavailable. Select a class available in the timetable.');
});
