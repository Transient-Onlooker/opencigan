import './admin.css';
import './webhooks.css';
import './standalone-theme';
import { readLocale, saveLocale, type Locale } from './locale';
import { applyWebhookLocale } from './webhooks-i18n';

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const input = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
const scheduleSubjects = () => document.querySelector<HTMLTextAreaElement>('#schedule-subjects')!;
const select = (id: string) => document.querySelector<HTMLSelectElement>(`#${id}`)!;
const state = document.querySelector<HTMLElement>('#state')!;
const languageSelect = select('language');
const manage = document.querySelector<HTMLElement>('#manage')!;
const table = document.querySelector<HTMLElement>('#deliveries')!;
const templateBody = document.querySelector<HTMLTextAreaElement>('#template-body')!;
const templateFormat = select('template-format');
const templateErrors = document.querySelector<HTMLElement>('#template-errors')!;
const templatePreview = document.querySelector<HTMLElement>('#template-preview')!;
const templatePreviewFormat = document.querySelector<HTMLElement>('#template-preview-format')!;
const templateSave = document.querySelector<HTMLButtonElement>('#template-save')!;
const templateDefaults = '{school} {grade}학년 {classroom}반 · {date} {period}교시 ({type})\n{before} → {after}';
const templateVariables = new Set(['school', 'grade', 'classroom', 'date', 'period', 'type', 'before', 'after']);
const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')];
let templateProvider = '';
let savedTemplate: { template: string | null; discordEmbed: boolean } | null = null;
let previewTimer = 0;
let previewRevision = 0;
let controller = new AbortController();
let rotationToken = '';
let actionRunning = false;
let scheduleSubjectsContract = false;
let subjectOptionsContract = false;
type SubjectOption = { subject: string; time: string; message: string | null };
let subjectOptions: SubjectOption[] = [];
let locale: Locale = 'ko';
try { locale = readLocale(window.localStorage); } catch { /* Storage may be unavailable. */ }
let stateMessage = '';
let templatePreviewError = '';
let scopeParts: { school: string; grade: number; classroom: number; provider: string; dropped: number } | null = null;
let deliveryItems: Array<{ event_id: string; state: string; attempts: number; last_status?: number | null; next_at?: number | null }> = [];

const englishMessages: Record<string, string> = {
  'API가 연결된 배포 주소에서 이용해 주세요.': 'Please use a deployment connected to the API.',
  '구독 ID와 관리 토큰을 확인해 주세요.': 'Check the subscription ID and management token.',
  '요청이 많아요. 잠시 후 다시 시도해 주세요.': 'There have been too many requests. Please try again shortly.',
  '서버에서 알림 기능을 사용할 수 없어요.': 'Notifications are unavailable on the server.',
  '요청을 처리하지 못했어요.': 'Could not complete the request.',
  '요청을 처리하지 못했어요. ({status})': 'Could not complete the request. ({status})',
  '요청을 처리하지 못했어요. ({statusCode})': 'Could not complete the request. ({statusCode})',
  '다음 처리 시각': 'Next processing time', '마지막 전송 성공 시각': 'Last successful delivery',
  '대기': 'Pending', '전송 중': 'Sending', '성공': 'Delivered', '실패': 'Failed', '취소': 'Canceled',
  '구독 정보를 불러왔어요.': 'Subscription loaded.',
  '원본 과목명과 정확히 일치하는 오늘 수업을 모아 알립니다. 선택한 요일·교시·과목·교사 조건도 적용됩니다.': 'Sends one reminder for today’s lessons whose original subject names exactly match. Selected weekday, period, subject, and teacher filters also apply.',
  '선택한 조건에 맞는 당일 관측 변경을 모아 알립니다. 변경이 없으면 보내지 않습니다.': 'Sends a summary of observed changes today that match the selected filters. Nothing is sent when there are no changes.',
  '선택한 조건에 맞는 변경이 관측되면 알림을 대기열에 추가합니다.': 'Queues a notification when an observed change matches the selected filters.',
  '준비할 과목을 한 개 이상 입력해 주세요.': 'Enter at least one subject to prepare for.',
  '준비할 과목은 최대 10개까지 입력할 수 있어요.': 'You can enter up to 10 subjects.',
  '과목명은 각각 50자 이내로 입력해 주세요.': 'Each subject name must be 50 characters or fewer.',
  '중복된 과목을 제거해 주세요.': 'Remove duplicate subjects.',
  '알림 일정을 저장했어요.': 'Notification schedule saved.',
  '예약 알림을 껐어요.': 'Scheduled notifications turned off.',
  '클립보드를 사용할 수 없는 환경입니다.': 'Clipboard access is unavailable in this environment.',
  '관리 링크를 복사했어요.': 'Management link copied.',
  '템플릿 내용을 입력해 주세요.': 'Enter template text.',
  '템플릿은 1,200자 이내로 입력해 주세요.': 'Template text must be 1,200 characters or fewer.',
  '닫는 중괄호가 없는 변수가 있어요.': 'A variable is missing its closing brace.',
  '지원하지 않는 변수예요: {variable}': 'Unsupported variable: {variable}',
  '짝이 맞지 않는 중괄호가 있어요.': 'There is an unmatched brace.',
  'Discord 임베드 미리보기': 'Discord embed preview',
  'Google Chat 메시지 미리보기': 'Google Chat message preview',
  'Discord 메시지 미리보기': 'Discord message preview',
  '입력한 템플릿을 확인해 주세요.': 'Check the template text.',
  '미리보기를 불러오지 못했어요.': 'Could not load the preview.',
  '템플릿 응답을 확인하지 못했어요.': 'Could not validate the template response.',
  '기본 템플릿으로 초기화했어요.': 'Reset to the default template.',
  '알림 템플릿을 저장했어요.': 'Notification template saved.',
  '주소에서 관리 정보를 지우지 못했어요. 주소를 직접 지우고 다시 시도해 주세요.': 'Could not remove management credentials from the address. Remove them manually and try again.',
  '관리 링크의 형식이 올바르지 않아요.': 'The management link is invalid.',
  '구독을 만들었어요. 관리 링크 또는 ID와 토큰을 보관해 주세요. 토큰은 다시 표시되지 않아요.': 'Subscription created. Save the management link or the ID and token. The token will not be shown again.',
  '관리 정보를 변경했어요. 진행 중이던 변경 요청은 처리 여부를 다시 확인해 주세요.': 'Management credentials changed. Check whether the in-progress request completed.',
  '새 링크를 안전하게 보관한 뒤 교체하세요.': 'Save the new link safely before replacing it.',
  '새 관리 링크를 준비하지 못했어요.': 'Could not prepare a new management link.',
  '새 링크를 복사했어요.': 'New link copied.',
  '새 링크를 먼저 저장해 주세요.': 'Save the new link first.',
  '기존 관리 링크가 작동하지 않게 됩니다. 교체할까요?': 'The current management link will stop working. Replace it?',
  '이전 구독의 관리 링크가 교체됐어요. 보관한 새 링크를 사용해 주세요.': 'The previous subscription’s management link was replaced. Use the new link you saved.',
  '관리 링크를 교체했어요. 이전 링크는 작동하지 않습니다.': 'Management link replaced. The previous link no longer works.',
  '교체 결과를 확인하지 못했어요. 보관한 새 링크와 기존 링크로 각각 확인해 주세요.': 'Could not confirm the replacement. Check using both the saved new link and the previous link.',
  '방해 금지 시작과 종료를 서로 다르게 입력해 주세요.': 'Quiet hours must have different start and end times.',
  '알림 조건을 저장했어요.': 'Notification filters saved.',
  '전송 주소를 변경했어요.': 'Destination address updated.',
  '테스트 알림을 대기열에 넣었어요. 전송 상태를 확인해 주세요.': 'Test notification queued. Check its delivery status.',
  '전송 상태를 새로 불러왔어요.': 'Delivery status refreshed.',
  '이 구독과 대기 중인 알림을 삭제할까요?': 'Delete this subscription and its pending notifications?',
  '구독을 삭제했어요.': 'Subscription deleted.',
  '관리 정보를 지웠어요.': 'Management credentials cleared.',
  '구독 범위: {school} · Grade {grade}, Class {classroom} · {provider} · {dropped} dropped': 'Subscription: {school} · Grade {grade}, Class {classroom} · {provider} · {dropped} dropped',
};

function t(message: string): string {
  if (locale === 'ko') return message;
  const exact = englishMessages[message];
  if (exact) return exact;
  const requestStatus = message.match(/^요청을 처리하지 못했어요\. \((\d+)\)$/);
  if (requestStatus) return `Could not complete the request. (${requestStatus[1]})`;
  const unsupportedVariable = message.match(/^지원하지 않는 변수예요: (.+)$/);
  if (unsupportedVariable) return `Unsupported variable: ${unsupportedVariable[1]}`;
  return message;
}

function setState(message: string) {
  stateMessage = message;
  state.textContent = t(message);
}

function renderScope() {
  if (!scopeParts) return;
  const { school, grade, classroom, provider, dropped } = scopeParts;
  document.querySelector('#scope')!.textContent = locale === 'en'
    ? `Subscription: ${school} · Grade ${grade}, Class ${classroom} · ${provider} · ${dropped} dropped`
    : `${school} · ${grade}학년 ${classroom}반 · ${provider} · 누락 ${dropped}건`;
}

function renderDeliveries() {
  table.replaceChildren();
  const states: Record<string, string> = { pending: '대기', leased: '전송 중', delivered: '성공', failed: '실패', canceled: '취소' };
  for (const item of deliveryItems) {
    const row = document.createElement('tr');
    for (const value of [item.event_id, t(states[item.state] ?? item.state), item.attempts, item.last_status ?? '—']) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    const appendTime = (kind: 'next' | 'success', timestampValue: number | null | undefined) => {
      const cell = document.createElement('td');
      if (timestampValue !== null && timestampValue !== undefined &&
          ((kind === 'next' && item.state === 'pending') || (kind === 'success' && item.state === 'delivered'))) {
        const timestamp = new Date(timestampValue * 1000);
        if (!Number.isNaN(timestamp.getTime())) {
          const time = document.createElement('time');
          time.dateTime = timestamp.toISOString();
          const localTime = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
          time.textContent = localTime;
          time.setAttribute('aria-label', `${t(kind === 'next' ? '다음 처리 시각' : '마지막 전송 성공 시각')}: ${localTime}`);
          cell.append(time);
        }
      }
      row.append(cell);
    };
    appendTime('next', item.next_at);
    appendTime('success', item.next_at);
    table.append(row);
  }
}

function setLocale(next: Locale) {
  locale = next;
  languageSelect.value = locale;
  try { saveLocale(window.localStorage, locale); } catch { /* Language remains usable without storage. */ }
  applyWebhookLocale(locale);
  setState(stateMessage);
  renderScope();
  renderDeliveries();
  updateScheduleFields();
  const templateError = validateTemplate(templateBody.value);
  templateErrors.textContent = t(templateError);
  if (templatePreviewError) templatePreview.textContent = t(templatePreviewError);
  if (templatePreview.dataset.format === 'embed') templatePreviewFormat.textContent = t('Discord 임베드 미리보기');
  else templatePreviewFormat.textContent = templateProvider === 'generic' ? '일반 웹훅 메시지 미리보기' : templateProvider === 'slack' ? 'Slack 메시지 미리보기' : t(templateProvider === 'google-chat' ? 'Google Chat 메시지 미리보기' : 'Discord 메시지 미리보기');
}

async function call(path: string, method = 'GET', payload?: unknown, authenticated = true) {
  const active = controller;
  if (!base && location.hostname.endsWith('.github.io')) throw new Error('API가 연결된 배포 주소에서 이용해 주세요.');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (authenticated) headers.Authorization = `Bearer ${input('token').value}`;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}/api/v1/webhooks${path}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.any([active.signal, AbortSignal.timeout(10_000)]) });
  if (!response.ok) throw new Error(response.status === 401 ? '구독 ID와 관리 토큰을 확인해 주세요.' : response.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : response.status === 503 ? '서버에서 알림 기능을 사용할 수 없어요.' : `요청을 처리하지 못했어요. (${response.status})`);
  const result = await response.json();
  if (active !== controller || active.signal.aborted) throw new DOMException('Request canceled', 'AbortError');
  return result;
}

function subscriptionPath() {
  const id = input('id').value.trim();
  if (!/^[A-Za-z0-9_-]{24}$/.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(input('token').value)) throw new Error('구독 ID와 관리 토큰을 확인해 주세요.');
  return `/${id}`;
}

async function run(action: () => Promise<void>) {
  actionRunning = true;
  buttons.forEach((button) => { if (button.id !== 'lock') button.disabled = true; });
  const active = controller;
  try { await action(); } catch (error) { if (!active.signal.aborted) setState(error instanceof Error ? error.message : '요청을 처리하지 못했어요.'); }
  finally { if (active === controller) { actionRunning = false; buttons.forEach((button) => { button.disabled = false; }); } }
}

function reset() {
  controller.abort(); controller = new AbortController();
  actionRunning = false;
  window.clearTimeout(previewTimer);
  previewRevision += 1;
  input('id').value = ''; input('token').value = ''; input('destination').value = ''; input('new-destination').value = '';
  clearRotation();
  manage.hidden = true; table.replaceChildren(); deliveryItems = []; scopeParts = null;
  document.querySelector<HTMLFormElement>('#filters')!.reset(); document.querySelector('#scope')!.textContent = '';
  templateProvider = ''; templateBody.value = templateDefaults; templateFormat.value = 'text';
  savedTemplate = null;
  templateFormat.disabled = false; templateSave.disabled = true; templateErrors.textContent = ''; templatePreviewError = '';
  templateBody.removeAttribute('aria-invalid'); templatePreview.textContent = '';
  templatePreview.dataset.format = 'text'; templatePreview.dataset.invalid = 'false'; templatePreviewFormat.textContent = '';
  document.querySelector<HTMLElement>('#schedule-editor')!.hidden = true;
  document.querySelector<HTMLFormElement>('#schedule-form')!.reset();
  scheduleSubjectsContract = false;
  subjectOptionsContract = false; subjectOptions = []; renderSubjectOptions();
  updateScheduleFields();
  buttons.forEach((button) => { button.disabled = false; });
}

function clearRotation() {
  rotationToken = ''; input('rotation-link').value = ''; input('rotation-saved').checked = false;
  document.querySelector<HTMLElement>('#rotation')!.hidden = true;
}

async function loadDeliveries(path: string) {
  const result = await call(`${path}/deliveries`);
  deliveryItems = result.deliveries;
  renderDeliveries();
}

async function load() {
  const active = controller;
  const token = input('token').value;
  manage.hidden = true; table.replaceChildren();
  const path = subscriptionPath();
  const result = await call(path);
  const templateEditor = document.querySelector<HTMLElement>('#template-editor')!;
  templateEditor.hidden = true;
  savedTemplate = null;
  try {
    await loadTemplate(path, result.provider, active, token);
    templateEditor.hidden = false;
  } catch {
    // Older servers may not provide template management yet.
  }
  if (active !== controller || active.signal.aborted) return;
  const scheduleEditor = document.querySelector<HTMLElement>('#schedule-editor')!;
  scheduleEditor.hidden = true;
  void loadSchedule(path, input('token').value, controller);
  const f = result.filters ?? {};
  input('subject').value = f.subject ?? ''; input('teacher').value = f.teacher ?? '';
  select('weekday').value = String(f.weekday ?? ''); input('period').value = String(f.period ?? ''); select('kind').value = f.type ?? '';
  input('quiet-start').value = f.quietHours?.start ?? ''; input('quiet-end').value = f.quietHours?.end ?? '';
  scopeParts = { school: result.school, grade: result.grade, classroom: result.classroom, provider: result.provider, dropped: result.dropped_events };
  renderScope();
  await loadDeliveries(path); manage.hidden = false;
  setState('구독 정보를 불러왔어요.');
}

async function loadSchedule(path: string, token: string, active: AbortController) {
  try {
    const response = await call(`${path}/schedule`);
    if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) return;
    if (response.schedule !== null && (typeof response.schedule !== 'object' ||
        !['immediate', 'daily_summary', 'subject_prep'].includes(response.schedule.mode) ||
        typeof response.schedule.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(response.schedule.time) ||
        (response.schedule.subject !== null && typeof response.schedule.subject !== 'string') ||
        (typeof response.schedule.subject === 'string' && /[\r\n]/.test(response.schedule.subject)))) throw new Error('invalid schedule');
    select('schedule-mode').value = response.schedule?.mode ?? 'immediate';
    input('schedule-time').value = response.schedule?.time ?? '07:30';
    const configuredSubjects = response.schedule?.subjects;
    if (configuredSubjects !== undefined && configuredSubjects !== null &&
        (!Array.isArray(configuredSubjects) || configuredSubjects.length < 1 || configuredSubjects.length > 10 ||
         configuredSubjects.some((value: unknown) => typeof value !== 'string' || !value.trim() || value.trim().length > 50 || /[\r\n]/.test(value)) ||
         new Set(configuredSubjects.map((value: string) => value.trim())).size !== configuredSubjects.length ||
         response.schedule?.subject !== configuredSubjects[0])) throw new Error('invalid schedule');
    scheduleSubjectsContract = Array.isArray(configuredSubjects);
    scheduleSubjects().value = scheduleSubjectsContract
      ? configuredSubjects.map((value: string) => value.trim()).join('\n')
      : response.schedule?.subject ?? '체육';
    const options = response.schedule?.subjectOptions;
    const names = scheduleSubjects().value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    if (options !== undefined && (!Array.isArray(options) || options.length !== names.length ||
        options.some((option: SubjectOption, index: number) => !option || option.subject !== names[index] ||
          typeof option.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(option.time) ||
          (option.message !== null && typeof option.message !== 'string')))) throw new Error('invalid schedule');
    subjectOptionsContract = Array.isArray(options);
    subjectOptions = subjectOptionsContract ? options.map((option: SubjectOption) => ({ ...option })) : [];
    input('subject-options-enabled').checked = subjectOptionsContract;
    renderSubjectOptions();
    updateScheduleFields();
    document.querySelector<HTMLElement>('#schedule-editor')!.hidden = false;
  } catch {
    // The optional scheduler is disabled on older or unconfigured servers.
  }
}

function updateScheduleFields() {
  const mode = select('schedule-mode').value;
  const subject = mode === 'subject_prep';
  document.querySelector<HTMLElement>('#schedule-explanation')!.textContent = t(subject
    ? '원본 과목명과 정확히 일치하는 오늘 수업을 모아 알립니다. 선택한 요일·교시·과목·교사 조건도 적용됩니다.'
    : mode === 'daily_summary'
      ? '선택한 조건에 맞는 당일 관측 변경을 모아 알립니다. 변경이 없으면 보내지 않습니다.'
      : '선택한 조건에 맞는 변경이 관측되면 알림을 대기열에 추가합니다.');
  document.querySelector<HTMLElement>('#schedule-time-label')!.hidden = mode === 'immediate';
  input('schedule-time').required = mode !== 'immediate';
  document.querySelector<HTMLElement>('#schedule-subject-label')!.hidden = !subject;
  document.querySelector<HTMLElement>('#subject-options-section')!.hidden = !subject;
  scheduleSubjects().required = subject;
}

function renderSubjectOptions() {
  const container = document.querySelector<HTMLElement>('#subject-options')!;
  container.replaceChildren();
  if (!input('subject-options-enabled').checked) return;
  const names = scheduleSubjects().value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean).slice(0, 10);
  subjectOptions = names.map((subject) => subjectOptions.find((option) => option.subject === subject) ??
    { subject, time: input('schedule-time').value || '07:30', message: null });
  subjectOptions.forEach((option) => {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend'); legend.textContent = option.subject; group.append(legend);
    const timeLabel = document.createElement('label'); timeLabel.textContent = '알림 시각';
    const time = document.createElement('input'); time.type = 'time'; time.required = true; time.value = option.time;
    time.addEventListener('input', () => { option.time = time.value; }); timeLabel.append(time);
    const messageLabel = document.createElement('label'); messageLabel.textContent = '알림 문구';
    const message = document.createElement('textarea'); message.maxLength = 1200; message.rows = 2; message.value = option.message ?? '';
    message.addEventListener('input', () => { option.message = message.value || null; }); messageLabel.append(message);
    const previewButton = document.createElement('button'); previewButton.type = 'button'; previewButton.textContent = '문구 미리보기';
    const preview = document.createElement('p'); preview.setAttribute('role', 'status'); preview.setAttribute('aria-live', 'polite');
    previewButton.addEventListener('click', () => {
      const originalMessage = option.message;
      if (!originalMessage && !savedTemplate) { preview.textContent = '공통 템플릿을 불러오지 못했어요.'; return; }
      const text = originalMessage || savedTemplate?.template || '{school} {grade}학년 {classroom}반 · {date}\n{after}';
      const error = validateTemplate(text);
      if (error) { preview.textContent = error; return; }
      const active = controller;
      const currentSubject = option.subject;
      preview.textContent = '미리보기 불러오는 중…';
      void call(`${subscriptionPath()}/template/preview`, 'POST', {
        template: text, subject: currentSubject,
        discordEmbed: originalMessage ? templateProvider === 'discord' && templateFormat.value === 'embed' : savedTemplate?.discordEmbed ?? false,
      }).then((result) => {
        if (active !== controller || active.signal.aborted || !group.isConnected || option.message !== originalMessage) return;
        const payload = result.payload;
        const content = payload?.content ?? payload?.text ?? payload?.embeds?.[0]?.description;
        preview.textContent = typeof content === 'string' ? `예시: ${content}` : '미리보기를 불러오지 못했어요.';
      }).catch(() => {
        if (active === controller && !active.signal.aborted && group.isConnected) preview.textContent = '미리보기를 불러오지 못했어요.';
      });
    });
    const testButton = document.createElement('button'); testButton.type = 'button'; testButton.textContent = '예시 알림 시험 전송';
    testButton.addEventListener('click', () => {
      if (actionRunning) return;
      void run(async () => {
        const text = option.message || savedTemplate?.template || '{school} {grade}학년 {classroom}반 · {date}\n{after}';
        if (!option.message && !savedTemplate) throw new Error('공통 템플릿을 불러오지 못했어요.');
        const error = validateTemplate(text);
        if (error) throw new Error(error);
        if (!window.confirm('예시 알림을 연결된 채널로 전송할까요?')) return;
        const path = subscriptionPath(), active = controller, token = input('token').value;
        await call(`${path}/test`, 'POST', { template: text, subject: option.subject,
          discordEmbed: option.message ? templateProvider === 'discord' && templateFormat.value === 'embed' : savedTemplate?.discordEmbed ?? false });
        if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) return;
        await loadDeliveries(path);
        setState('예시 알림을 대기열에 넣었어요. 전송 상태를 확인해 주세요.');
      });
    });
    group.append(timeLabel, messageLabel, previewButton, testButton, preview); container.append(group);
  });
}
scheduleSubjects().addEventListener('input', renderSubjectOptions);
input('subject-options-enabled').addEventListener('change', renderSubjectOptions);

function parseScheduleSubjects() {
  const subjects = scheduleSubjects().value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  if (!subjects.length) throw new Error('준비할 과목을 한 개 이상 입력해 주세요.');
  if (subjects.length > 10) throw new Error('준비할 과목은 최대 10개까지 입력할 수 있어요.');
  if (subjects.some((value) => value.length > 50)) throw new Error('과목명은 각각 50자 이내로 입력해 주세요.');
  if (new Set(subjects).size !== subjects.length) throw new Error('중복된 과목을 제거해 주세요.');
  return subjects;
}

select('schedule-mode').addEventListener('change', updateScheduleFields);
document.querySelector('#schedule-form')!.addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    const path = subscriptionPath(), token = input('token').value, active = controller;
    const mode = select('schedule-mode').value;
    const subjects = mode === 'subject_prep' ? parseScheduleSubjects() : null;
    const payload: Record<string, unknown> = {
      mode, time: input('schedule-time').value || '07:30',
      subject: subjects ? subjects[0] : null,
    };
    if (scheduleSubjectsContract || (subjects && subjects.length > 1)) payload.subjects = subjects;
    if (subjects && input('subject-options-enabled').checked) {
      payload.subjects = subjects;
      payload.subjectOptions = subjectOptions;
    } else if (subjectOptionsContract) {
      payload.subjects = subjects;
      payload.subjectOptions = null;
    }
    await call(`${path}/schedule`, 'PUT', payload);
    if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) return;
    scheduleSubjectsContract = Boolean(subjects && subjects.length > 1);
    subjectOptionsContract = Boolean(subjects && input('subject-options-enabled').checked);
    setState('알림 일정을 저장했어요.');
  });
});
document.querySelector('#schedule-reset')!.addEventListener('click', () => {
  void run(async () => {
    const path = subscriptionPath(), token = input('token').value, active = controller;
    await call(`${path}/schedule`, 'DELETE');
    if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) return;
    select('schedule-mode').value = 'immediate'; input('schedule-time').value = '07:30';
    scheduleSubjectsContract = false; subjectOptionsContract = false; subjectOptions = [];
    input('subject-options-enabled').checked = false; renderSubjectOptions(); scheduleSubjects().value = '체육'; updateScheduleFields();
    setState('예약 알림을 껐어요.');
  });
});

async function copyLink() {
  const id = input('id').value.trim();
  const token = input('token').value.trim();
  if (!/^[A-Za-z0-9_-]{24}$/.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new Error('구독 ID와 관리 토큰을 확인해 주세요.');
  }
  const link = `${location.origin}${location.pathname}#id=${id}&token=${token}`;
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(link);
    setState('관리 링크를 복사했어요.');
  } else {
    throw new Error('클립보드를 사용할 수 없는 환경입니다.');
  }
}

function validateTemplate(value: string) {
  if (!value.trim()) return '템플릿 내용을 입력해 주세요.';
  if (value.length > 1200) return '템플릿은 1,200자 이내로 입력해 주세요.';
  for (let index = 0; index < value.length;) {
    if (value[index] === '{') {
      if (value[index + 1] === '{') { index += 2; continue; }
      const end = value.indexOf('}', index + 1);
      if (end < 0) return '닫는 중괄호가 없는 변수가 있어요.';
      if (!templateVariables.has(value.slice(index + 1, end))) return `지원하지 않는 변수예요: ${value.slice(index, end + 1)}`;
      index = end + 1;
    } else if (value[index] === '}') {
      if (value[index + 1] !== '}') return '짝이 맞지 않는 중괄호가 있어요.';
      index += 2;
    } else index += 1;
  }
  return '';
}

function templatePayload() {
  return { template: templateBody.value, discordEmbed: templateProvider === 'discord' && templateFormat.value === 'embed' };
}

function setPreview(payload: Record<string, unknown>) {
  const embed = Array.isArray(payload.embeds);
  const content = payload.content ?? payload.text ?? (Array.isArray(payload.embeds)
    ? (payload.embeds[0] as Record<string, unknown> | undefined)?.description
    : '');
  templatePreview.textContent = typeof content === 'string' ? content : '';
  templatePreviewError = '';
  templatePreview.dataset.format = embed ? 'embed' : 'text';
  templatePreview.dataset.invalid = 'false';
  templatePreviewFormat.textContent = templateProvider === 'generic' ? '일반 웹훅 메시지 미리보기' : templateProvider === 'slack' ? 'Slack 메시지 미리보기' : t(embed ? 'Discord 임베드 미리보기' : templateProvider === 'google-chat' ? 'Google Chat 메시지 미리보기' : 'Discord 메시지 미리보기');
}

async function previewTemplate() {
  const revision = ++previewRevision;
  const invalid = validateTemplate(templateBody.value);
  templateErrors.textContent = t(invalid);
  templateBody.setAttribute('aria-invalid', String(Boolean(invalid)));
  if (invalid) {
    templatePreviewError = '입력한 템플릿을 확인해 주세요.';
    templatePreview.textContent = t(templatePreviewError);
    templatePreview.dataset.invalid = 'true';
    return;
  }
  try {
    const result = await call(`${subscriptionPath()}/template/preview`, 'POST', templatePayload());
    if (revision === previewRevision) setPreview(result.payload);
  } catch (error) {
    if (!controller.signal.aborted && revision === previewRevision) {
      templatePreviewError = error instanceof Error ? error.message : '미리보기를 불러오지 못했어요.';
      templatePreview.textContent = t(templatePreviewError);
      templatePreview.dataset.invalid = 'true';
    }
  }
}

function queuePreview() {
  window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => { void previewTemplate(); }, 250);
}

async function loadTemplate(path: string, provider: string, active: AbortController, token: string) {
  const result = await call(`${path}/template`);
  if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) throw new Error('stale subscription');
  if ((result.template !== null && typeof result.template !== 'string') || typeof result.discordEmbed !== 'boolean') {
    throw new Error('템플릿 응답을 확인하지 못했어요.');
  }
  templateProvider = result.provider ?? provider ?? '';
  savedTemplate = { template: result.template, discordEmbed: result.discordEmbed };
  templateBody.value = result.template ?? templateDefaults;
  templateFormat.value = result.discordEmbed === true ? 'embed' : 'text';
  templateFormat.disabled = templateProvider !== 'discord';
  templateSave.disabled = false;
  await previewTemplate();
}

templateBody.addEventListener('input', queuePreview);
templateFormat.addEventListener('change', queuePreview);
document.querySelectorAll<HTMLButtonElement>('[data-template-variable]').forEach((button) => {
  button.addEventListener('click', () => {
    const variable = `{${button.dataset.templateVariable}}`;
    templateBody.setRangeText(variable, templateBody.selectionStart, templateBody.selectionEnd, 'end');
    templateBody.focus();
    queuePreview();
  });
});
document.querySelector('#template-reset')!.addEventListener('click', () => {
  void run(async () => {
    const path = subscriptionPath(), active = controller, token = input('token').value;
    await call(`${path}/template`, 'DELETE');
    if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) return;
    savedTemplate = { template: null, discordEmbed: false };
    templateBody.value = templateDefaults; templateFormat.value = 'text';
    await previewTemplate();
    setState('기본 템플릿으로 초기화했어요.');
  });
});
templateSave.addEventListener('click', () => {
  void run(async () => {
    const invalid = validateTemplate(templateBody.value);
    templateErrors.textContent = t(invalid);
    templateBody.setAttribute('aria-invalid', String(Boolean(invalid)));
    if (invalid) return;
    const path = subscriptionPath(), active = controller, token = input('token').value, payload = templatePayload();
    await call(`${path}/template`, 'PUT', payload);
    if (active !== controller || active.signal.aborted || input('token').value !== token || `/${input('id').value.trim()}` !== path) return;
    savedTemplate = { template: payload.template, discordEmbed: payload.discordEmbed };
    await previewTemplate();
    setState('알림 템플릿을 저장했어요.');
  });
});

function initFromFragment() {
  const hash = location.hash;
  if (!hash) return;
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch {
    reset(); input('token').type = 'password';
    setState('주소에서 관리 정보를 지우지 못했어요. 주소를 직접 지우고 다시 시도해 주세요.');
    return;
  }
  const raw = hash.replace(/^#/, '');
  const params = new URLSearchParams(raw);
  const id = params.get('id')?.trim() ?? '';
  const token = params.get('token')?.trim() ?? '';
  if (params.size === 2 && params.getAll('id').length === 1 && params.getAll('token').length === 1 &&
      /^[A-Za-z0-9_-]{24}$/.test(id) && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    reset(); input('token').type = 'password';
    input('id').value = id; input('token').value = token; void run(load);
  } else {
    reset(); input('token').type = 'password';
    setState('관리 링크의 형식이 올바르지 않아요.');
  }
}

document.querySelector('#create')!.addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    const result = await call('', 'POST', { school: input('school').value.trim(), grade: Number(input('grade').value), class: Number(input('classroom').value), destination: input('destination').value }, false);
    input('destination').value = ''; input('id').value = result.id; input('token').value = result.token; input('token').type = 'text';
    setState('구독을 만들었어요. 관리 링크 또는 ID와 토큰을 보관해 주세요. 토큰은 다시 표시되지 않아요.');
  });
});
document.querySelector('#connect')!.addEventListener('submit', (event) => { event.preventDefault(); input('token').type = 'password'; void run(load); });
document.querySelector('#copy-link')?.addEventListener('click', () => { void run(copyLink); });
for (const id of ['id', 'token']) input(id).addEventListener('input', () => {
  const wasBusy = actionRunning;
  controller.abort(); controller = new AbortController();
  actionRunning = false;
  window.clearTimeout(previewTimer); previewRevision += 1;
  manage.hidden = true; table.replaceChildren(); clearRotation();
  buttons.forEach((button) => { button.disabled = false; });
  if (wasBusy) setState('관리 정보를 변경했어요. 진행 중이던 변경 요청은 처리 여부를 다시 확인해 주세요.');
});
document.querySelector('#prepare-rotation')!.addEventListener('click', () => {
  try {
    subscriptionPath();
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    rotationToken = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    input('rotation-link').value = `${location.origin}${location.pathname}#id=${input('id').value.trim()}&token=${rotationToken}`;
    input('rotation-saved').checked = false;
    document.querySelector<HTMLElement>('#rotation')!.hidden = false;
    setState('새 링크를 안전하게 보관한 뒤 교체하세요.');
  } catch { setState('새 관리 링크를 준비하지 못했어요.'); }
});
document.querySelector('#copy-rotation')!.addEventListener('click', () => { void run(async () => {
  await navigator.clipboard.writeText(input('rotation-link').value);
  setState('새 링크를 복사했어요.');
}); });
document.querySelector('#rotate-token')!.addEventListener('click', () => {
  if (!rotationToken || !input('rotation-saved').checked) { setState('새 링크를 안전하게 보관한 뒤 교체하세요.'); return; }
  if (!window.confirm(t('기존 관리 링크가 작동하지 않게 됩니다. 교체할까요?'))) return;
  void run(async () => {
    const newToken = rotationToken;
    const active = controller;
    const originalId = input('id').value;
    const originalToken = input('token').value;
    try {
      const result = await call(`${subscriptionPath()}/rotate`, 'POST', { newToken });
      if (active.signal.aborted) return;
      if (result?.rotated !== true) throw new Error('invalid rotation response');
      if (input('id').value !== originalId || input('token').value !== originalToken) {
        setState('이전 구독의 관리 링크가 교체됐어요. 보관한 새 링크를 사용해 주세요.');
        return;
      }
      input('token').value = newToken; input('token').type = 'password'; clearRotation();
      setState('관리 링크를 교체했어요. 이전 링크는 작동하지 않습니다.');
    } catch {
      if (!active.signal.aborted) setState('교체 결과를 확인하지 못했어요. 보관한 새 링크와 기존 링크로 각각 확인해 주세요.');
    }
  });
});
document.querySelector('#filters')!.addEventListener('submit', (event) => {
  event.preventDefault(); void run(async () => {
    const filters: Record<string, unknown> = {};
    for (const key of ['subject', 'teacher']) if (input(key).value.trim()) filters[key] = input(key).value.trim();
    if (select('weekday').value) filters.weekday = Number(select('weekday').value);
    if (input('period').value) filters.period = Number(input('period').value);
    if (select('kind').value) filters.type = select('kind').value;
    const start = input('quiet-start').value, end = input('quiet-end').value;
    if (start || end) { if (!start || !end || start === end) throw new Error('방해 금지 시작과 종료를 서로 다르게 입력해 주세요.'); filters.quietHours = { start, end }; }
    await call(subscriptionPath(), 'PUT', { filters }); setState('알림 조건을 저장했어요.');
  });
});
document.querySelector('#destination-form')!.addEventListener('submit', (event) => {
  event.preventDefault(); void run(async () => {
    await call(subscriptionPath(), 'PUT', { destination: input('new-destination').value });
    input('new-destination').value = '';
    setState('전송 주소를 변경했어요.');
  });
});
document.querySelector('#test')!.addEventListener('click', () => { void run(async () => { const path = subscriptionPath(); await call(`${path}/test`, 'POST'); await loadDeliveries(path); setState('테스트 알림을 대기열에 넣었어요. 전송 상태를 확인해 주세요.'); }); });
document.querySelector('#refresh')!.addEventListener('click', () => { void run(async () => { await loadDeliveries(subscriptionPath()); setState('전송 상태를 새로 불러왔어요.'); }); });
document.querySelector('#delete')!.addEventListener('click', () => { if (!window.confirm(t('이 구독과 대기 중인 알림을 삭제할까요?'))) return; void run(async () => { await call(subscriptionPath(), 'DELETE'); reset(); setState('구독을 삭제했어요.'); }); });
document.querySelector('#lock')!.addEventListener('click', () => { reset(); input('token').type = 'password'; setState('관리 정보를 지웠어요.'); });

languageSelect.value = locale;
applyWebhookLocale(locale);
languageSelect.addEventListener('change', () => setLocale(languageSelect.value === 'en' ? 'en' : 'ko'));
window.addEventListener('hashchange', initFromFragment);
initFromFragment();
