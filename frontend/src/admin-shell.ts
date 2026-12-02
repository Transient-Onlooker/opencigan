import './admin.css';
import './standalone-theme';
import { mountSuggestions } from './admin-suggestions';
import { mountSchoolUsage, type SchoolUsageSession } from './admin-school-usage';
import { mountAnalyticsArchive } from './admin-archive';
import { mountAdmin } from './admin';
import { mountAccessLogs } from './access-logs';
import { readAnimations } from './preferences';
import { readLocale, type Locale } from './locale';
import analyticsTemplate from '../analytics.html?raw';
import accessLogsTemplate from '../access-logs.html?raw';

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const form = document.querySelector<HTMLFormElement>('#admin-login')!;
const input = document.querySelector<HTMLInputElement>('#admin-token')!;
const state = document.querySelector<HTMLElement>('#admin-state')!;
const workspace = document.querySelector<HTMLElement>('#admin-workspace')!;
const content = document.querySelector<HTMLElement>('#admin-content')!;
const submit = form.querySelector<HTMLButtonElement>('button')!;
let token = '';
let generation = 0;
let loginRequest: AbortController | undefined;
let disposeContent: (() => void) | undefined;
const schoolUsageSession: SchoolUsageSession = { days: '', refresh: '0' };
let locale: Locale = 'ko';
try { locale = readLocale(localStorage); } catch { /* Korean remains available without storage. */ }
const text = (ko: string, en: string) => locale === 'en' ? en : ko;
if (locale === 'en') {
  document.documentElement.lang = 'en';
  document.title = 'Administration · OpenCigan';
  document.querySelectorAll<HTMLElement>('[data-en]').forEach(element => { element.textContent = element.dataset.en ?? ''; });
  workspace.setAttribute('aria-label', 'Administration menu');
  workspace.querySelector('nav')?.setAttribute('aria-label', 'Administrative sections');
}

function applyMotionPreference() {
  try {
    document.body.classList.toggle('motion-off', !readAnimations(localStorage));
  } catch {
    document.body.classList.add('motion-off');
  }
}

applyMotionPreference();
window.addEventListener('storage', (event) => {
  if (event.key === 'opensigan-animations' || event.key === null) applyMotionPreference();
});

function clearContent() {
  disposeContent?.();
  disposeContent = undefined;
  content.replaceChildren();
}

function lock() {
  generation++;
  loginRequest?.abort();
  loginRequest = undefined;
  token = '';
  schoolUsageSession.days = ''; schoolUsageSession.refresh = '0';
  input.value = '';
  clearContent();
  workspace.hidden = true;
  form.hidden = false;
  submit.disabled = false;
  state.textContent = text('잠겼습니다.', 'Locked.');
  input.focus();
}

function showPage(page: string) {
  if (!token || !['analytics', 'logs', 'anomalies', 'history', 'suggestions', 'status', 'schools', 'archive'].includes(page)) return;
  ++generation;
  clearContent();
  document.querySelectorAll<HTMLButtonElement>('[data-page]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.page === page));
  });
  const panel = document.createElement('div');
  panel.className = 'admin-view';
  panel.lang = 'ko';
  content.append(panel);
  if (page === 'suggestions') {
    disposeContent = mountSuggestions(panel, token, base);
    return;
  }
  if (page === 'schools') {
    disposeContent = mountSchoolUsage(panel, token, base, schoolUsageSession);
    return;
  }
  if (page === 'archive') {
    disposeContent = mountAnalyticsArchive(panel, token, base);
    return;
  }
  if ((page === 'history' && import.meta.env.VITE_HISTORY_STATS_ENABLED !== '1') || (page === 'anomalies' && import.meta.env.VITE_ACCESS_ANOMALIES_ENABLED !== '1')) {
    const notice = document.createElement('p'); notice.setAttribute('role', 'status');
    panel.lang = locale;
    notice.textContent = page === 'history'
      ? text('시간표 관측 통계가 이 배포에서 활성화되지 않았습니다.', 'Timetable observations are disabled on this deployment.')
      : text('이상 접근 검토가 이 배포에서 활성화되지 않았습니다.', 'Unusual activity review is disabled on this deployment.');
    panel.append(notice); return;
  }
  if (page === 'status') {
    panel.lang = locale;
    const controller = new AbortController();
    disposeContent = () => controller.abort();
    const unavailable = text('백엔드 응답을 확인하지 못했습니다.', 'Could not verify the backend response.');
    const heading = document.createElement('h2'); heading.textContent = text('서비스 상태', 'Service status');
    const message = document.createElement('p'); message.setAttribute('role', 'status'); message.textContent = text('확인 중…', 'Checking…');
    const description = document.createElement('p'); description.textContent = text('백엔드 프로세스의 응답 상태입니다. 원본 시간표 서버의 상태는 이용 통계의 갱신 관측에서 확인하세요.', 'This checks whether the backend is responding. For the timetable source, see refresh observations under Usage.');
    panel.append(heading, message, description);
    void fetch(`${base}/api/v1/status`, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
      .then(async (response) => {
        const data = await response.json();
        if (!controller.signal.aborted) message.textContent = response.ok && data.status === 'ok' && data.scope === 'process liveness'
          ? text('백엔드 프로세스 응답 정상', 'The backend is responding.') : unavailable;
      })
      .catch(() => { if (!controller.signal.aborted) message.textContent = unavailable; });
    return;
  }
  const isAnalytics = page === 'analytics' || page === 'history';
  const template = new DOMParser().parseFromString(isAnalytics ? analyticsTemplate : accessLogsTemplate, 'text/html');
  const main = template.querySelector('main');
  const viewError = text('관리 화면을 불러오지 못했습니다.', 'Could not load the administrator view.');
  if (!main) { state.textContent = viewError; return; }
  main.querySelector('header')?.remove();
  panel.replaceChildren(...Array.from(main.childNodes));
  const field = panel.querySelector<HTMLInputElement>('#token');
  if (!field) { panel.replaceChildren(); state.textContent = viewError; return; }
  field.required = false;
  field.closest('label')?.setAttribute('hidden', '');
  panel.querySelector(isAnalytics ? '#clear' : '#lock-btn')?.setAttribute('hidden', '');
  const readToken = () => token;
  disposeContent = isAnalytics ? mountAdmin(panel, readToken) : mountAccessLogs(panel, readToken);
  if (page === 'analytics' || page === 'logs') {
    panel.querySelector(isAnalytics ? '#history-stats-section' : '#anomaly-review')?.setAttribute('hidden', '');
    if (page === 'analytics') panel.querySelector<HTMLFormElement>('#login')?.requestSubmit();
  } else {
    panel.querySelector(isAnalytics ? '#login' : '#filter-form')?.setAttribute('hidden', '');
    panel.querySelector('#state')?.setAttribute('hidden', '');
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const candidate = input.value.trim();
  if (!candidate) return;
  loginRequest?.abort();
  const controller = new AbortController();
  loginRequest = controller;
  const current = ++generation;
  submit.disabled = true;
  state.textContent = text('인증 중…', 'Verifying…');
  const denied = new Error(text('관리자 토큰을 확인해 주세요.', 'Check the administrator token.'));
  const rateLimited = new Error(text('요청이 많아요. 잠시 후 다시 시도해 주세요.', 'Too many requests. Try again shortly.'));
  const unverified = new Error(text('관리자 인증을 확인할 수 없습니다. 관리자 기능 상태를 확인해 주세요.', 'Could not verify administrator access. Check whether the administrator API is available.'));
  try {
    let verified = false;
    for (const path of ['/api/v1/admin/analytics?days=7', '/api/v1/admin/access-logs?limit=1', '/api/v1/admin/suggestions?limit=1']) {
      const response = await fetch(`${base}${path}`, {
        headers: { Authorization: `Bearer ${candidate}`, Accept: 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (response.status === 401) throw denied;
      if (response.status === 429) throw rateLimited;
      if (response.ok) {
        const data = await response.json();
        verified = path.includes('/analytics?') ? Array.isArray(data.daily) && Array.isArray(data.routes) : path.includes('/suggestions?') ? Array.isArray(data.suggestions) : Array.isArray(data.items);
        if (verified) break;
      }
    }
    if (!verified) throw unverified;
    if (controller.signal.aborted || current !== generation) return;
    token = candidate;
    input.value = '';
    form.hidden = true;
    workspace.hidden = false;
    state.textContent = '';
    showPage('analytics');
  } catch (error) {
    if (!controller.signal.aborted && current === generation) state.textContent = error instanceof Error && (error === denied || error === rateLimited || error === unverified)
      ? error.message : text('인증을 확인하지 못했습니다.', 'Could not verify administrator access.');
  } finally {
    if (current === generation) submit.disabled = false;
  }
});
document.querySelector('#admin-lock')!.addEventListener('click', lock);
document.querySelectorAll<HTMLButtonElement>('[data-page]').forEach((button) => button.addEventListener('click', () => showPage(button.dataset.page ?? '')));
window.addEventListener('pagehide', lock);
