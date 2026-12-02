import { readLocale } from './locale';

export type SchoolUsageSession = { days: string; refresh: string };

export function mountSchoolUsage(container: HTMLElement, token: string, base: string, session: SchoolUsageSession = { days: '', refresh: '0' }): () => void {
  let english = false;
  try { english = readLocale(localStorage) === 'en'; } catch { /* Use Korean without storage. */ }
  const t = (ko: string, en: string) => english ? en : ko;
  container.lang = t('ko', 'en');
  let activeToken = token;
  let controller: AbortController | undefined;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  let appliedDays = session.days;
  let resultPage = 0;
  const heading = document.createElement('h2'); heading.textContent = t('학교별 조회', 'Usage by school');
  const note = document.createElement('p'); note.textContent = t('보존된 접속 로그의 조회 건수입니다. 시간표와 급식은 서로 다른 학교 식별자를 사용합니다.', 'Counts come from retained access logs. Timetables and meals use different school IDs.');
  const form = document.createElement('form');
  const label = document.createElement('label'); label.textContent = t('조회 기간', 'Date range');
  const select = document.createElement('select');
  for (const [value, text] of [['', t('기본 보존 기간', 'Default retention period')], ['1', t('오늘', 'Today')], ['3', t('최근 3일', 'Last 3 days')], ['7', t('최근 7일', 'Last 7 days')]]) {
    const option = document.createElement('option'); option.value = value; option.textContent = text; select.append(option);
  }
  label.append(select);
  const daysLabel = document.createElement('label'); daysLabel.textContent = t('직접 입력 (일)', 'Custom range (days)');
  const daysInput = document.createElement('input'); daysInput.type = 'number'; daysInput.min = '1'; daysInput.max = '90'; daysInput.step = '1'; daysInput.placeholder = t('직접 입력', 'Enter days');
  const retentionHint = document.createElement('span');
  daysLabel.append(daysInput, retentionHint);
  const button = document.createElement('button'); button.type = 'submit'; button.textContent = t('조회', 'Apply');
  const refreshLabel = document.createElement('label'); refreshLabel.textContent = t('자동 갱신', 'Auto refresh');
  const refreshSelect = document.createElement('select');
  for (const [value, text] of [['0', t('사용 안 함', 'Off')], ['60', t('1분', '1 minute')], ['300', t('5분', '5 minutes')]]) {
    const option = document.createElement('option'); option.value = value; option.textContent = text; refreshSelect.append(option);
  }
  if (appliedDays && Array.from(select.options).some(option => option.value === appliedDays)) select.value = appliedDays;
  else if (appliedDays) daysInput.value = appliedDays;
  refreshSelect.value = session.refresh;
  refreshLabel.append(refreshSelect); form.append(label, daysLabel, button, refreshLabel);
  const state = document.createElement('p'); state.setAttribute('role', 'status'); state.setAttribute('aria-live', 'polite');
  const results = document.createElement('div'); container.replaceChildren(heading, note, form, state, results);

  async function load() {
    controller?.abort(); controller = new AbortController(); const current = controller;
    const query = new URLSearchParams({ limit: '50' }); if (appliedDays) query.set('days', appliedDays);
    state.textContent = t('불러오는 중…', 'Loading…'); button.disabled = true; results.replaceChildren();
    try {
      const response = await fetch(`${base}/api/v1/admin/school-usage?${query}`, {
        headers: { Authorization: `Bearer ${activeToken}`, Accept: 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) {
        let code = '';
        try { code = (await response.json()).code ?? ''; } catch { /* Keep the status-based message for non-JSON errors. */ }
        const message = response.status === 400 ? t('선택한 기간이 로그 보존 기간을 초과합니다.', 'The selected range exceeds the log retention period.')
          : response.status === 401 ? t('관리자 토큰을 확인해 주세요.', 'Check the administrator token.')
          : response.status === 429 ? t('요청이 많아요. 잠시 후 다시 시도해 주세요.', 'Too many requests. Try again shortly.')
          : code === 'access_logs_disabled' ? t('학교별 조회 통계가 이 배포에서 비활성화되어 있습니다.', 'Usage by school is disabled on this deployment.')
          : code === 'access_logs_unavailable' ? t('학교별 조회 통계 저장소에 연결할 수 없습니다.', 'The school usage store is unavailable.')
          : t('학교별 조회 통계를 사용할 수 없습니다.', 'Usage by school is unavailable.');
        if (!disposed && !current.signal.aborted) state.textContent = message;
        return;
      }
      const data = await response.json();
      if (disposed || current.signal.aborted || controller !== current) return;
      if (!Array.isArray(data.items)) {
        state.textContent = t('통계 응답을 확인하지 못했습니다.', 'The statistics response could not be read.');
        return;
      }
      if (Number.isInteger(data.retention_days) && data.retention_days > 0) {
        daysInput.max = String(data.retention_days);
        daysInput.title = t(`조회 가능한 최대 기간: ${data.retention_days}일`, `Maximum date range: ${data.retention_days} days`);
        retentionHint.textContent = t(`최대 ${data.retention_days}일`, `Up to ${data.retention_days} days`);
      }
      if (!query.has('days') && Number.isInteger(data.retention_days) && data.retention_days > 0) {
        for (const option of Array.from(select.options)) {
          if (option.value && Number(option.value) > data.retention_days) option.remove();
        }
      }
      const countText = t(`${data.items.length}개 항목`, `${data.items.length} ${data.items.length === 1 ? 'entry' : 'entries'}`);
      state.textContent = `${data.start_day} ~ ${data.end_day} · ${countText}${data.has_more ? t(' (상위 50개)', ' (top 50)') : ''}`;
      if (!data.items.length) { results.textContent = t('조회 기록이 없습니다.', 'No requests recorded.'); return; }
      const table = document.createElement('table');
      const header = document.createElement('tr');
      for (const text of [t('자료', 'Data'), t('학교', 'School'), t('식별자', 'Identifier'), t('조회 수', 'Requests')]) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = text; header.append(th); }
      const head = document.createElement('thead'); head.append(header); table.append(head);
      const body = document.createElement('tbody');
      const maxRequests = Math.max(1, ...data.items.map((item: { requests: number }) => Number.isFinite(item.requests) ? item.requests : 0));
      resultPage = Math.min(resultPage, Math.max(0, Math.ceil(data.items.length / 20) - 1));
      const renderPage = () => {
      body.replaceChildren();
      for (const item of data.items.slice(resultPage * 20, (resultPage + 1) * 20)) {
        const row = document.createElement('tr');
        const timetableCode = item.datatype === 'timetable' && !item.school_name
          ? String(item.school_id).match(/^([0-9]+):/)?.[1]
          : undefined;
        const identifier = item.datatype === 'timetable' && !item.school_name
          ? timetableCode || t('식별자 미확인', 'Unknown identifier')
          : item.school_id;
        for (const value of [item.datatype === 'timetable' ? t('시간표', 'Timetable') : t('급식', 'Meals'), item.school_name || t('이름 미확인', 'Unknown name'), identifier]) {
          const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
        }
        const count = document.createElement('td'); count.textContent = String(item.requests);
        const bar = document.createElement('span'); bar.className = item.datatype === 'timetable' ? 'school-bar school-bar--timetable' : 'school-bar school-bar--meals';
        bar.style.width = `${Math.max(0, Math.min(100, Number(item.requests) / maxRequests * 100))}%`; bar.setAttribute('aria-hidden', 'true'); count.append(bar); row.append(count);
        body.append(row);
      }
      };
      renderPage();
      table.append(body); const wrapper = document.createElement('div'); wrapper.className = 'scroll'; wrapper.tabIndex = 0; wrapper.append(table); results.append(wrapper);
      if (data.items.length > 20) {
        const navigation = document.createElement('nav'); navigation.lang = 'ko'; navigation.setAttribute('aria-label', '학교별 조회 페이지 탐색');
        const previous = document.createElement('button'); previous.type = 'button'; previous.textContent = '이전';
        const next = document.createElement('button'); next.type = 'button'; next.textContent = '다음';
        const pageStatus = document.createElement('span'); pageStatus.setAttribute('aria-live', 'polite');
        const updatePage = () => { renderPage(); previous.disabled = resultPage === 0; next.disabled = (resultPage + 1) * 20 >= data.items.length; pageStatus.textContent = ` ${resultPage + 1} / ${Math.ceil(data.items.length / 20)} `; };
        previous.addEventListener('click', () => { if (resultPage > 0) { resultPage--; updatePage(); if (previous.disabled) next.focus(); } });
        next.addEventListener('click', () => { if ((resultPage + 1) * 20 < data.items.length) { resultPage++; updatePage(); if (next.disabled) previous.focus(); } });
        navigation.append(previous, pageStatus, next); results.append(navigation); updatePage();
      }
    } catch {
      if (!disposed && !current.signal.aborted) state.textContent = t('통계를 불러오지 못했습니다.', 'Could not load statistics.');
    } finally { if (!disposed && controller === current) button.disabled = false; }
  }
  select.addEventListener('change', () => { daysInput.value = ''; });
  daysInput.addEventListener('input', () => { if (daysInput.value) select.value = ''; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    appliedDays = daysInput.value || select.value;
    resultPage = 0;
    session.days = appliedDays;
    void load();
  });
  function startRefresh() {
    if (refreshTimer !== undefined) clearInterval(refreshTimer);
    refreshTimer = undefined;
    const seconds = Number(refreshSelect.value);
    if (seconds === 60 || seconds === 300) refreshTimer = setInterval(() => {
      if (!disposed && activeToken && !button.disabled && document.visibilityState === 'visible') void load();
    }, seconds * 1000);
  }
  refreshSelect.addEventListener('change', () => { session.refresh = refreshSelect.value; startRefresh(); });
  startRefresh();
  void load();
  return () => { disposed = true; if (refreshTimer !== undefined) clearInterval(refreshTimer); controller?.abort(); activeToken = ''; container.replaceChildren(); };
}
