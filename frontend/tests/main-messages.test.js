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
