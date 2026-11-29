import './admin.css';
import './standalone-theme';
import { readLocale, saveLocale, type Locale } from './locale';

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const state = document.querySelector<HTMLElement>('#status')!;
const checked = document.querySelector<HTMLElement>('#checked')!;
const refresh = document.querySelector<HTMLButtonElement>('#refresh')!;
const localeSelect = document.querySelector<HTMLSelectElement>('#locale')!;
const messages = {
  ko: { home: '← OpenCigan으로 돌아가기', title: '서비스 상태', heading: '백엔드 응답', refresh: '다시 확인', scope: '백엔드 프로세스의 응답을 확인합니다. 시간표 원본과 급식 제공처의 상태는 포함되지 않습니다.', loading: '확인 중입니다.', ok: '백엔드 프로세스가 응답합니다.', error: '백엔드 응답을 확인하지 못했습니다.', checked: '마지막 확인' },
  en: { home: '← Back to OpenCigan', title: 'Service status', heading: 'Backend response', refresh: 'Check again', scope: 'This checks the backend process response. Timetable and meal providers are not included.', loading: 'Checking…', ok: 'The backend process is responding.', error: 'Could not verify the backend response.', checked: 'Last checked' },
} as const;
let locale: Locale;
try { locale = readLocale(localStorage); } catch { locale = 'ko'; }
let result: 'loading' | 'ok' | 'error' = 'loading';
let checkedAt: Date | null = null;

function render() {
  const text = messages[locale];
  document.documentElement.lang = locale;
  document.title = `${text.title} · OpenCigan`;
  document.querySelector<HTMLElement>('#home')!.textContent = text.home;
  document.querySelector<HTMLElement>('#title')!.textContent = text.title;
  document.querySelector<HTMLElement>('#backend-heading')!.textContent = text.heading;
  document.querySelector<HTMLElement>('#scope')!.textContent = text.scope;
  refresh.textContent = text.refresh;
  state.textContent = text[result];
  checked.textContent = checkedAt ? `${text.checked} ${new Intl.DateTimeFormat(locale === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Seoul' }).format(checkedAt)} KST` : '';
  localeSelect.value = locale;
}

async function checkStatus() {
  refresh.disabled = true;
  result = 'loading';
  checkedAt = null;
  render();
  try {
    const response = await fetch(`${base}/api/v1/status`, {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    result = response.ok && data.status === 'ok' && data.scope === 'process liveness' ? 'ok' : 'error';
  } catch {
    result = 'error';
  } finally {
    checkedAt = new Date();
    refresh.disabled = false;
    render();
  }
}

localeSelect.addEventListener('change', () => {
  locale = localeSelect.value === 'en' ? 'en' : 'ko';
  try { saveLocale(localStorage, locale); } catch { /* Storage may be blocked. */ }
  render();
});
refresh.addEventListener('click', () => { void checkStatus(); });
void checkStatus();
