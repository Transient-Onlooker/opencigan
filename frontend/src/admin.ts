import { createAnalyticsCharts } from './admin-charts';

interface Summary {
  periodDays?: number;
  visitors: number; sessions: number; pageViews: number; apiRequests: number;
  apiErrorRate: number; apiAverageMs: number; droppedApiEvents: number;
  cacheStatuses?: Record<string, number>; cacheObserved?: number; failureKinds?: Record<string, number>;
  refreshObservations?: Record<string, { result: 'success' | 'failure' | 'not_cached'; observedAt: string; lastSuccessAt?: string; lastFailureAt?: string; lastFailureKind?: string; lastFailureDetail?: string; lastFailureHttpStatus?: number | null; lastFailureFallback?: 'stale' | 'none'; durationMs?: number; origin?: 'timetable' | 'calendar' | null }>;
  cacheWaitObservations?: Record<string, { waitMs: number; observedAt: string }>;
  apiHourly?: { hour: string; requests: number; errors: number; upstream_errors: number; overload_errors: number }[];
  cacheHourly?: { hour: string; cache_observed?: number | null; cache_hits?: number | null; cache_misses?: number | null; stale_responses?: number | null }[];
  daily: { day: string; visitors: number; sessions: number; page_views: number; api_requests: number }[];
  routes: { route: string; requests: number; errors: number; avg_ms: number; data_failures?: number; overload_errors?: number; unclassified_server_errors?: number; cache_observed?: number; cache_hits?: number; cache_misses?: number; stale_responses?: number }[];
}

interface HistoryStatsResponse {
  observed: boolean;
  totalChanges: number | null;
  byType?: { added: number; changed: number; deleted: number } | null;
  affectedClasses?: number | null;
  lastObservedAt?: string | null;
  retainedSince?: string | null;
  comparisonCoverage?: string | null;
  changesByObservedDay?: { date: string; count: number }[] | null;
  subjectPeriods?: { subject: string; classPeriods: number }[] | null;
  teacherOverlaps?: { date: string; period: number; teacher: string; classes: { grade: number; class: number }[] }[] | null;
  sourceUpdateObservations?: { distinctTimestamps: number; intervalCount: number; meanIntervalSeconds: number | null; firstSourceAt: string; lastSourceAt: string } | null;
}

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const historyStatsEnabled = import.meta.env.VITE_HISTORY_STATS_ENABLED === '1';

export function mountAdmin(root: HTMLElement | Document, getToken?: () => string): () => void {
  const isDocument = 'createElement' in root;
  const doc = isDocument ? root : root.ownerDocument;
  const loginForm = root.querySelector<HTMLFormElement>('#login')!;
  const token = root.querySelector<HTMLInputElement>('#token')!;
  const readToken = getToken ?? (() => token.value);
  const days = root.querySelector<HTMLSelectElement>('#days')!;
  const autoRefresh = root.querySelector<HTMLSelectElement>('#auto-refresh')!;
  const button = root.querySelector<HTMLButtonElement>('#load')!;
  const clearButton = root.querySelector<HTMLButtonElement>('#clear')!;
  const state = root.querySelector<HTMLParagraphElement>('#state')!;
  const results = root.querySelector<HTMLElement>('#results')!;
  const charts = root.querySelector<HTMLElement>('#charts')!;
  const metrics = root.querySelector<HTMLElement>('#metrics')!;
  const hourlyState = root.querySelector<HTMLElement>('#hourly-state')!;
  const hourlyTable = root.querySelector<HTMLElement>('#hourly-table')!;
  const cacheHourlyState = root.querySelector<HTMLElement>('#cache-hourly-state')!;
  const cacheHourlyTable = root.querySelector<HTMLElement>('#cache-hourly-table')!;
  const refreshState = root.querySelector<HTMLElement>('#refresh-state')!;
  const refreshTable = root.querySelector<HTMLElement>('#refresh-table')!;
  const historySection = root.querySelector<HTMLElement>('#history-stats-section');
  const historyForm = root.querySelector<HTMLFormElement>('#history-stats-form');
  const historySchool = root.querySelector<HTMLInputElement>('#history-school');
  const historyWeek = root.querySelector<HTMLInputElement>('#history-week');
  const historyButton = root.querySelector<HTMLButtonElement>('#history-stats-load');
  const historyState = root.querySelector<HTMLElement>('#history-stats-state');
  const historyResults = root.querySelector<HTMLElement>('#history-stats-results');
  let request: AbortController | undefined;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let historyRequest: AbortController | undefined;
  let disposed = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  function stopRefresh() {
    if (refreshTimer !== undefined) clearInterval(refreshTimer);
    refreshTimer = undefined;
    autoRefresh.value = '0';
  }

  autoRefresh.addEventListener('change', () => {
    if (refreshTimer !== undefined) clearInterval(refreshTimer);
    refreshTimer = undefined;
    const seconds = Number(autoRefresh.value);
    if (seconds === 60 || seconds === 300) refreshTimer = setInterval(() => {
      if (!disposed && readToken() && !button.disabled && doc.visibilityState === 'visible') loginForm.requestSubmit();
    }, seconds * 1000);
  }, { signal });

  if (historySection && historyStatsEnabled) {
    historySection.hidden = false;
  }

  function rows(selector: string, values: (string | number)[][]) {
    const body = root.querySelector(selector)!;
    body.replaceChildren();
    for (const valuesRow of values) {
      const row = doc.createElement('tr');
      for (const value of valuesRow) {
        const cell = doc.createElement('td');
        cell.textContent = String(value);
        row.append(cell);
      }
      body.append(row);
    }
  }

  const tablePages = new Map<string, number>();
  function paginatedRows(selector: string, values: (string | number)[][], label: string) {
    const body = root.querySelector<HTMLElement>(selector)!;
    const wrapper = body.closest('.scroll')!;
    let controls = wrapper.nextElementSibling as HTMLElement | null;
    if (!controls?.matches(`[data-pagination-for="${selector.slice(1)}"]`)) {
      controls = doc.createElement('nav');
      controls.dataset.paginationFor = selector.slice(1);
      controls.setAttribute('aria-label', `${label} 페이지 탐색`);
      wrapper.after(controls);
    }
    controls.replaceChildren();
    controls.hidden = values.length <= 20;
    let page = Math.min(tablePages.get(selector) ?? 0, Math.max(0, Math.ceil(values.length / 20) - 1));
    const previous = doc.createElement('button'); previous.type = 'button'; previous.textContent = '이전';
    const next = doc.createElement('button'); next.type = 'button'; next.textContent = '다음';
    const status = doc.createElement('span'); status.setAttribute('aria-live', 'polite');
    const render = () => {
      tablePages.set(selector, page);
      rows(selector, values.slice(page * 20, (page + 1) * 20));
      previous.disabled = page === 0;
      next.disabled = (page + 1) * 20 >= values.length;
      status.textContent = ` ${page + 1} / ${Math.max(1, Math.ceil(values.length / 20))} `;
    };
    previous.addEventListener('click', () => { if (page > 0) { page--; render(); if (previous.disabled) next.focus(); } });
    next.addEventListener('click', () => { if ((page + 1) * 20 < values.length) { page++; render(); if (next.disabled) previous.focus(); } });
    controls.append(previous, status, next);
    render();
  }

  function clearResults() {
    results.hidden = true;
    tablePages.clear();
    root.querySelectorAll('[data-pagination-for]').forEach((element) => element.remove());
    charts.replaceChildren();
    metrics.replaceChildren();
    rows('#daily', []);
    rows('#routes', []);
    rows('#hourly', []);
    rows('#cache-hourly', []);
    hourlyTable.hidden = true;
    hourlyState.textContent = '';
    cacheHourlyTable.hidden = true;
    cacheHourlyState.textContent = '';
    rows('#refresh-observations', []);
    refreshTable.hidden = true;
    refreshState.textContent = '';
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    request?.abort();
    const controller = new AbortController(); request = controller;
    const requestedDays = Number(days.value);
    button.disabled = true; results.hidden = true; state.textContent = '통계를 불러오는 중…';
    try {
      if (!base && location.hostname.endsWith('.github.io')) throw new Error('API가 연결된 배포 주소에서 이용해 주세요.');
      const response = await fetch(`${base}/api/v1/admin/analytics?days=${requestedDays}`, {
        headers: { Authorization: `Bearer ${readToken()}`, Accept: 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(response.status === 401 ? '관리자 토큰을 확인해 주세요.' : response.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : response.status === 503 ? '서버의 통계 설정이나 저장소 상태를 확인해 주세요.' : `조회에 실패했습니다. (${response.status})`);
      const data: Summary = await response.json();
      if (disposed || controller.signal.aborted) return;
      charts.replaceChildren(...createAnalyticsCharts({ ...data, periodDays: data.periodDays ?? requestedDays }, doc));
      metrics.replaceChildren();
      const cache = data.cacheStatuses;
      const cacheTotal = cache && ['hit', 'miss', 'stale'].every((key) => typeof cache[key] === 'number')
        ? cache.hit + cache.miss + cache.stale : undefined;
      const cacheObserved = data.cacheObserved ?? cacheTotal;
      const cacheWasObserved = cacheObserved !== undefined && cacheObserved > 0;
      const cacheCount = (key: string) => cache?.[key] == null || cacheObserved === undefined ? '미제공' : cacheWasObserved ? cache[key] : '미관측';
      const cards: [string, string | number][] = [
        ['방문 브라우저', data.visitors], ['세션', data.sessions], ['페이지 조회', data.pageViews],
        ['API 요청', data.apiRequests], ['API 오류율', `${(data.apiErrorRate * 100).toFixed(2)}%`],
        ['평균 처리 시간', `${data.apiAverageMs} ms`], ['이 프로세스의 누락 이벤트', data.droppedApiEvents],
        ['캐시 관측 응답', cacheObserved === undefined ? '미제공' : cacheObserved === 0 ? '미관측' : cacheObserved],
        ['기록된 캐시 적중률', cache?.hit == null || cacheObserved === undefined ? '미제공' : cacheWasObserved ? `${(cache.hit / cacheObserved * 100).toFixed(1)}%` : '미관측'],
        ['캐시 적중', cacheCount('hit')], ['캐시 미스', cacheCount('miss')], ['이전 캐시 반환', cacheCount('stale')],
        ['데이터 조회 실패', data.failureKinds ? data.failureKinds.upstream_unavailable ?? 0 : '미제공'], ['과부하 차단', data.failureKinds ? data.failureKinds.service_overloaded ?? 0 : '미제공'],
      ];
      for (const [label, value] of cards) {
        const card = doc.createElement('div');
        const heading = doc.createElement('span'); heading.textContent = label;
        const number = doc.createElement('strong'); number.textContent = typeof value === 'number' ? value.toLocaleString('ko-KR') : value;
        card.append(heading, number); metrics.append(card);
      }
      paginatedRows('#daily', [...data.daily].sort((a, b) => b.day.localeCompare(a.day)).map((d) => [d.day, d.visitors, d.sessions, d.page_views, d.api_requests]), '일별 통계');
      paginatedRows('#routes', data.routes.map((r) => {
        const outcome = (value: number | undefined) => value == null ? '미제공' : r.cache_observed === 0 ? '미관측' : value;
        return [r.route, r.requests, r.errors, r.data_failures ?? '—', r.overload_errors ?? '—', r.unclassified_server_errors ?? '—', r.avg_ms, r.cache_observed == null ? '미제공' : r.cache_observed === 0 ? '미관측' : r.cache_observed, outcome(r.cache_hits), outcome(r.cache_misses), outcome(r.stale_responses)];
      }), '경로별 통계');
      const observations = data.refreshObservations;
      const resourceLabels = [['school_search', '시간표 학교 검색'], ['timetable', '시간표'], ['neis_school_search', '급식 학교 검색'], ['meals', '급식']];
      const failureLabels = new Map([['timeout', '시간 초과'], ['http', 'HTTP 오류'], ['network', '네트워크 오류'], ['provider_response', '응답 처리 오류'], ['other', '기타 오류']]);
      const failureDetails = new Map([['source_date', '원본 시작일 오류'], ['week_mismatch', '원본 주차 불일치'], ['payload', '응답 형식 오류']]);
      rows('#refresh-observations', observations ? resourceLabels.map(([key, label]) => {
        const entry = observations[key];
        const wait = data.cacheWaitObservations?.[key];
        const status = entry?.lastFailureHttpStatus;
        const httpStatus = typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 ? `HTTP ${status}` : '';
        const failure = entry?.lastFailureKind ? [
          entry.lastFailureKind === 'http' && httpStatus ? httpStatus : failureLabels.get(entry.lastFailureKind) ?? '알 수 없는 오류',
          entry.lastFailureKind !== 'http' ? httpStatus : '',
          failureDetails.get(entry.lastFailureDetail ?? ''),
          entry.lastFailureFallback === 'stale' ? '이전 데이터 반환' : entry.lastFailureFallback === 'none' ? '대체 데이터 없음' : '',
        ].filter(Boolean).join(' · ') : '—';
        return [label, entry?.origin === 'timetable' ? '시간표 조회' : entry?.origin === 'calendar' ? '캘린더 구독' : '—', entry ? entry.result === 'success' ? '성공' : entry.result === 'not_cached' ? '응답 수신 · 캐시 저장 불가' : '실패' : '아직 관측 없음', entry ? new Date(entry.observedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '—', entry?.lastSuccessAt ? new Date(entry.lastSuccessAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '—', entry?.lastFailureAt ? new Date(entry.lastFailureAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '—', typeof entry?.durationMs === 'number' ? `${entry.durationMs.toLocaleString('ko-KR')} ms` : '—', typeof wait?.waitMs === 'number' ? `${wait.waitMs.toLocaleString('ko-KR')} ms` : '—', wait?.observedAt ? new Date(wait.observedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '—', failure];
      }) : []);
      refreshTable.hidden = !observations;
      refreshState.textContent = observations ? '' : '현재 서버에서는 갱신 관측을 제공하지 않습니다.';
      const hourly = data.apiHourly;
      paginatedRows('#hourly', [...(hourly ?? [])].sort((a, b) => b.hour.localeCompare(a.hour)).map((h) => [h.hour.slice(0, 16).replace('T', ' '), h.requests, h.errors, h.upstream_errors, h.overload_errors]), '시간대별 API 상태');
      hourlyTable.hidden = !hourly?.length;
      hourlyState.textContent = !hourly ? '현재 서버에서는 시간대별 통계를 제공하지 않습니다.' : hourly.length ? '' : '최근 24시간에 기록된 API 요청이 없습니다.';
      const cacheHourly = data.cacheHourly;
      paginatedRows('#cache-hourly', [...(cacheHourly ?? [])].sort((a, b) => b.hour.localeCompare(a.hour)).map((h) => {
        const outcome = (value: number | null | undefined) => value == null ? '미제공' : h.cache_observed === 0 ? '미관측' : value;
        return [h.hour.slice(0, 16).replace('T', ' '), h.cache_observed == null ? '미제공' : h.cache_observed === 0 ? '미관측' : h.cache_observed, outcome(h.cache_hits), outcome(h.cache_misses), outcome(h.stale_responses)];
      }), '시간별 캐시 응답');
      cacheHourlyTable.hidden = !cacheHourly?.length;
      cacheHourlyState.textContent = !cacheHourly ? '현재 서버에서는 선택 기간별 시간대 캐시 지표를 제공하지 않습니다.' : cacheHourly.length ? '' : '선택 기간에 기록된 API 요청이 없습니다.';
      results.hidden = false;
      state.textContent = data.pageViews || data.apiRequests ? `조회 완료 · ${new Date().toLocaleTimeString('ko-KR')}` : '선택한 기간에 수집된 이용 기록이 없습니다.';
    } catch (error) {
      if (!disposed && !controller.signal.aborted) state.textContent = error instanceof Error ? error.message : '통계를 불러오지 못했습니다.';
    } finally {
      if (!disposed && request === controller) button.disabled = false;
    }
  }, { signal });

  function clearCredentialsAndResults() {
    stopRefresh();
    request?.abort(); request = undefined; button.disabled = false;
    historyRequest?.abort(); historyRequest = undefined;
    if (historyButton) historyButton.disabled = false;
    if (historyResults) { historyResults.hidden = true; historyResults.replaceChildren(); }
    if (historyState) historyState.textContent = '';
    token.value = '';
    clearResults();
    state.textContent = '';
  }

  clearButton.addEventListener('click', () => {
    clearCredentialsAndResults();
    state.textContent = '잠겼습니다. 다시 조회하려면 토큰을 입력하세요.';
    token.focus();
  }, { signal });

  if (isDocument) window.addEventListener('pagehide', clearCredentialsAndResults, { signal });

  if (historyStatsEnabled && historyForm && historySchool && historyWeek && historyButton && historyState && historyResults) {
    historyForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const adminToken = readToken().trim();
      if (!adminToken) {
        historyState.textContent = '상단의 관리자 토큰을 먼저 입력해 주세요.';
        token.focus();
        return;
      }
      const school = historySchool.value.trim();
      const week = historyWeek.value.trim();
      if (!school) {
        historyState.textContent = '학교 ID를 입력해 주세요.';
        historySchool.focus();
        return;
      }
      if (!week) {
        historyState.textContent = '주 시작일을 입력해 주세요.';
        historyWeek.focus();
        return;
      }
      historyRequest?.abort();
      const controller = new AbortController();
      historyRequest = controller;
      historyButton.disabled = true;
      historyResults.hidden = true;
      historyResults.replaceChildren();
      historyState.textContent = '이력 통계를 불러오는 중…';

      try {
        if (!base && location.hostname.endsWith('.github.io')) throw new Error('API가 연결된 배포 주소에서 이용해 주세요.');
        const query = new URLSearchParams({ school, week }).toString();
        const response = await fetch(`${base}/api/v1/admin/history-stats?${query}`, {
          headers: { Authorization: `Bearer ${adminToken}`, Accept: 'application/json' },
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok) {
          throw new Error(
            response.status === 401
              ? '관리자 토큰을 확인해 주세요.'
              : response.status === 400
              ? '조회 조건이 올바르지 않습니다. 학교 ID 및 월요일 날짜(YYYY-MM-DD)를 확인해 주세요.'
              : response.status === 503
              ? '서버의 이력 통계 설정이나 저장소 상태를 확인해 주세요.'
              : `조회에 실패했습니다. (${response.status})`
          );
        }
        const data: HistoryStatsResponse = await response.json();
        if (disposed || controller.signal.aborted) return;

        historyResults.replaceChildren();
        if (!data.observed) {
          const unobservedCard = doc.createElement('div');
          const noticeHeading = doc.createElement('strong');
          noticeHeading.textContent = '미관측 (유효한 최근 관측 기록 없음)';
          const noticeDesc = doc.createElement('p');
          noticeDesc.textContent = '선택한 학교 및 주차에 대한 최근 30일 이내 관측 기록이 존재하지 않거나 보존 기한이 만료되었습니다.';
          unobservedCard.append(noticeHeading, noticeDesc);
          if (data.retainedSince) {
            const limitInfo = doc.createElement('p');
            limitInfo.textContent = `30일 보존 한계: ${new Date(data.retainedSince).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} 이후 기록만 반영`;
            unobservedCard.append(limitInfo);
          }
          historyResults.append(unobservedCard);
          historyResults.hidden = false;
          historyState.textContent = '조회 완료 (미관측)';
        } else {
          const metricsContainer = doc.createElement('div');
          metricsContainer.className = 'metrics';

          if (!Number.isInteger(data.totalChanges) || data.totalChanges === null || data.totalChanges < 0) {
            throw new Error('서버의 통계 응답이 올바르지 않습니다.');
          }
          const total = data.totalChanges;
          const changeCard = doc.createElement('div');
          const changeLabel = doc.createElement('span');
          changeLabel.textContent = '보존된 관측 변경';
          const changeVal = doc.createElement('strong');
          changeVal.textContent = `${total.toLocaleString('ko-KR')}건`;
          changeCard.append(changeLabel, changeVal);
          metricsContainer.append(changeCard);

          const classCard = doc.createElement('div');
          const classLabel = doc.createElement('span');
          classLabel.textContent = '영향 학급 수';
          const classVal = doc.createElement('strong');
          classVal.textContent = typeof data.affectedClasses === 'number' ? `${data.affectedClasses.toLocaleString('ko-KR')}개 학급` : '—';
          classCard.append(classLabel, classVal);
          metricsContainer.append(classCard);

          if (data.byType) {
            const addedCard = doc.createElement('div');
            const addedLabel = doc.createElement('span');
            addedLabel.textContent = '추가';
            const addedVal = doc.createElement('strong');
            addedVal.textContent = `${(data.byType.added ?? 0).toLocaleString('ko-KR')}건`;
            addedCard.append(addedLabel, addedVal);
            metricsContainer.append(addedCard);

            const modCard = doc.createElement('div');
            const modLabel = doc.createElement('span');
            modLabel.textContent = '변경';
            const modVal = doc.createElement('strong');
            modVal.textContent = `${(data.byType.changed ?? 0).toLocaleString('ko-KR')}건`;
            modCard.append(modLabel, modVal);
            metricsContainer.append(modCard);

            const delCard = doc.createElement('div');
            const delLabel = doc.createElement('span');
            delLabel.textContent = '삭제';
            const delVal = doc.createElement('strong');
            delVal.textContent = `${(data.byType.deleted ?? 0).toLocaleString('ko-KR')}건`;
            delCard.append(delLabel, delVal);
            metricsContainer.append(delCard);
          }

          const infoDiv = doc.createElement('div');
          infoDiv.style.marginTop = '12px';

          if (total === 0) {
            const zeroNotice = doc.createElement('p');
            zeroNotice.textContent = '저장된 변경 기록 0건 · 비교 횟수와 관측 공백은 알 수 없음';
            infoDiv.append(zeroNotice);
          }

          if (data.lastObservedAt) {
            const obsP = doc.createElement('p');
            obsP.textContent = `마지막 관측 시각 (한국): ${new Date(data.lastObservedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}`;
            infoDiv.append(obsP);
          }
          if (data.retainedSince) {
            const retainP = doc.createElement('p');
            retainP.textContent = `30일 보존 한계: ${new Date(data.retainedSince).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} 이후 관측된 변경만 포함`;
            infoDiv.append(retainP);
          }
          const noteP = doc.createElement('p');
          noteP.textContent = '최근 30일 이내에 저장된 관측 변경만 집계하며 수집 사이 변경이나 보존 기한이 지난 변경은 포함되지 않습니다.';
          infoDiv.append(noteP);

          historyResults.append(metricsContainer, infoDiv);
          if (data.changesByObservedDay != null) {
            if (!Array.isArray(data.changesByObservedDay) || data.changesByObservedDay.some(item =>
              !item || typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isInteger(item.count) || item.count < 1)) {
              throw new Error('서버의 관측일별 통계 응답이 올바르지 않습니다.');
            }
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = '관측일별 변경 (한국 시간)';
            const description = doc.createElement('p');
            description.textContent = '변경을 발견한 날짜별 건수입니다. 실제 변경 시각이나 관측하지 못한 변경은 알 수 없습니다.';
            section.append(heading, description);
            if (!data.changesByObservedDay.length) {
              const empty = doc.createElement('p');
              empty.textContent = '보존된 관측 변경이 없습니다.';
              section.append(empty);
            } else {
              const list = doc.createElement('ul');
              for (const item of data.changesByObservedDay) {
                const row = doc.createElement('li');
                row.textContent = `${item.date}: ${item.count.toLocaleString('ko-KR')}건`;
                list.append(row);
              }
              section.append(list);
            }
            historyResults.append(section);
          }
          if (data.subjectPeriods !== undefined && data.subjectPeriods !== null) {
            if (!Array.isArray(data.subjectPeriods) || data.subjectPeriods.some(item => !item || typeof item.subject !== 'string' || !item.subject.trim() || !Number.isInteger(item.classPeriods) || item.classPeriods < 1)) {
              throw new Error('서버의 과목별 통계 응답이 올바르지 않습니다.');
            }
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = '최근 관측 시간표의 과목별 학급 교시';
            const description = doc.createElement('p');
            description.textContent = '학급·날짜·교시별 과목을 한 번씩 집계합니다. 한 교시에 여러 과목이 있으면 각각 포함하며, 제공되지 않은 수업은 포함되지 않습니다.';
            section.append(heading, description);
            if (data.subjectPeriods.length === 0) {
              const empty = doc.createElement('p');
              empty.textContent = '관측된 과목이 없습니다.';
              section.append(empty);
            } else {
              const list = doc.createElement('ul');
              for (const item of data.subjectPeriods) {
                const row = doc.createElement('li');
                row.textContent = `${item.subject}: ${item.classPeriods.toLocaleString('ko-KR')}학급 교시`;
                list.append(row);
              }
              section.append(list);
            }
            historyResults.append(section);
          }
          if (data.sourceUpdateObservations !== undefined) {
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = '원본 갱신 시각 관측';
            section.append(heading);
            const stats = data.sourceUpdateObservations;
            if (stats === null) {
              const empty = doc.createElement('p');
              empty.textContent = '기록된 원본 갱신 시각이 없어 간격을 알 수 없습니다.';
              section.append(empty);
            } else {
              if (!stats || !Number.isInteger(stats.distinctTimestamps) || stats.distinctTimestamps < 1 ||
                  !Number.isInteger(stats.intervalCount) || stats.intervalCount !== stats.distinctTimestamps - 1 ||
                  (stats.intervalCount === 0 ? stats.meanIntervalSeconds !== null :
                    typeof stats.meanIntervalSeconds !== 'number' || !Number.isFinite(stats.meanIntervalSeconds) || stats.meanIntervalSeconds <= 0) ||
                  typeof stats.firstSourceAt !== 'string' || Number.isNaN(Date.parse(stats.firstSourceAt)) ||
                  typeof stats.lastSourceAt !== 'string' || Number.isNaN(Date.parse(stats.lastSourceAt))) {
                throw new Error('서버의 원본 갱신 관측 응답이 올바르지 않습니다.');
              }
              const summary = doc.createElement('p');
              summary.textContent = stats.meanIntervalSeconds === null
                ? `서로 다른 원본 시각 ${stats.distinctTimestamps}개 · 간격을 계산하려면 2개 이상 필요합니다.`
                : `서로 다른 원본 시각 ${stats.distinctTimestamps}개 · 관측된 시각 사이 평균 ${(stats.meanIntervalSeconds / 3600).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}시간`;
              section.append(summary);
            }
            const note = doc.createElement('p');
            note.textContent = '최근 30일에 관측된 원본 표시 시각만 사용합니다. 수집 사이의 갱신이나 원본의 실제 갱신 주기는 알 수 없습니다.';
            section.append(note);
            historyResults.append(section);
          }
          if (data.teacherOverlaps !== undefined && data.teacherOverlaps !== null) {
            if (!Array.isArray(data.teacherOverlaps) || data.teacherOverlaps.some(item =>
              !item || typeof item.teacher !== 'string' || !item.teacher.trim() || typeof item.date !== 'string' ||
              !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isInteger(item.period) || item.period < 1 ||
              !Array.isArray(item.classes) || item.classes.length < 2 || item.classes.some(room =>
                !room || !Number.isInteger(room.grade) || room.grade < 1 || !Number.isInteger(room.class) || room.class < 1))) {
              throw new Error('서버의 교사 일정 응답이 올바르지 않습니다.');
            }
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = '확인이 필요한 교사 일정 겹침';
            const description = doc.createElement('p');
            description.textContent = '같은 이름이 같은 날짜·교시에 여러 학급에 표시된 관측입니다. 합반 수업이나 동명이인일 수 있어 실제 충돌로 확정할 수 없습니다.';
            section.append(heading, description);
            if (data.teacherOverlaps.length === 0) {
              const empty = doc.createElement('p');
              empty.textContent = '관측된 일정 겹침이 없습니다.';
              section.append(empty);
            } else {
              const list = doc.createElement('ul');
              for (const item of data.teacherOverlaps) {
                const row = doc.createElement('li');
                const classes = item.classes.map(room => `${room.grade}학년 ${room.class}반`).join(', ');
                row.textContent = `${item.date} ${item.period}교시 · ${item.teacher} · ${classes}`;
                list.append(row);
              }
              section.append(list);
            }
            historyResults.append(section);
          }
          historyResults.hidden = false;
          historyState.textContent = `조회 완료 · ${new Date().toLocaleTimeString('ko-KR')}`;
        }
      } catch (error) {
        if (!disposed && !controller.signal.aborted) {
          historyState.textContent = error instanceof Error ? error.message : '이력 통계를 불러오지 못했습니다.';
        }
      } finally {
        if (!disposed && historyRequest === controller) historyButton.disabled = false;
      }
    }, { signal });
  }

  return () => {
    if (disposed) return;
    disposed = true;
    listeners.abort();
    clearCredentialsAndResults();
  };
}
