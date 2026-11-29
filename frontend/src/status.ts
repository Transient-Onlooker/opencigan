import './admin.css';
import './standalone-theme';

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const state = document.querySelector<HTMLElement>('#status')!;
const checked = document.querySelector<HTMLElement>('#checked')!;
const refresh = document.querySelector<HTMLButtonElement>('#refresh')!;

async function checkStatus() {
  refresh.disabled = true;
  state.textContent = '확인 중입니다.';
  checked.textContent = '';
  try {
    const response = await fetch(`${base}/api/v1/status`, {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    state.textContent = response.ok && data.status === 'ok' && data.scope === 'process liveness'
      ? '백엔드 프로세스가 응답합니다.' : '백엔드 응답을 확인하지 못했습니다.';
  } catch {
    state.textContent = '백엔드 응답을 확인하지 못했습니다.';
  } finally {
    checked.textContent = `마지막 확인 ${new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Seoul' }).format(new Date())}`;
    refresh.disabled = false;
  }
}

refresh.addEventListener('click', () => { void checkStatus(); });
void checkStatus();
