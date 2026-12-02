import { createAnalyticsCharts } from './admin-charts';
import { readLocale, type Locale } from './locale';

interface Summary {
  visitors: number; sessions: number; pageViews: number; apiRequests: number;
  apiErrorRate: number; apiAverageMs: number; droppedApiEvents: number;
  cacheStatuses?: Record<string, number>; cacheObserved?: number; failureKinds?: Record<string, number>;
  refreshObservations?: Record<string, { result: 'success' | 'failure' | 'not_cached'; observedAt: string; lastSuccessAt?: string; lastFailureAt?: string; lastFailureKind?: string; durationMs?: number; origin?: 'timetable' | 'calendar' | null }>;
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
  let locale: Locale = 'ko';
  try { locale = readLocale(localStorage); } catch { /* Keep Korean available without storage. */ }
  const t = (ko: string, en: string) => locale === 'en' ? en : ko;
  const displayLocale = t('ko-KR', 'en-US');
  const kst = (timestamp: string) => new Date(timestamp).toLocaleString(displayLocale, { timeZone: 'Asia/Seoul' });
  const changeCount = (count: number) => t(`${count.toLocaleString(displayLocale)}건`, `${count.toLocaleString(displayLocale)} ${count === 1 ? 'change' : 'changes'}`);
  if (locale === 'en') {
    if (isDocument) {
      doc.documentElement.lang = 'en';
      doc.title = 'Usage statistics · Opencigan';
    } else root.lang = 'en';
    for (const element of root.querySelectorAll<HTMLElement>('[data-en]')) element.textContent = element.dataset.en ?? '';
    for (const element of root.querySelectorAll<HTMLElement>('[data-en-label]')) element.setAttribute('aria-label', element.dataset.enLabel ?? '');
    for (const element of root.querySelectorAll<HTMLElement>('[data-en-placeholder]')) element.setAttribute('placeholder', element.dataset.enPlaceholder ?? '');
  }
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

  function clearResults() {
    results.hidden = true;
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
    button.disabled = true; results.hidden = true; state.textContent = t('통계를 불러오는 중…', 'Loading statistics…');
    try {
      if (!base && location.hostname.endsWith('.github.io')) throw new Error(t('API가 연결된 배포 주소에서 이용해 주세요.', 'Open the page on a site with API access.'));
      const response = await fetch(`${base}/api/v1/admin/analytics?days=${days.value}`, {
        headers: { Authorization: `Bearer ${readToken()}`, Accept: 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(response.status === 401 ? t('관리자 토큰을 확인해 주세요.', 'Check the administrator token.') : response.status === 429 ? t('요청이 많아요. 잠시 후 다시 시도해 주세요.', 'Too many requests. Try again shortly.') : response.status === 503 ? t('서버의 통계 설정이나 저장소 상태를 확인해 주세요.', 'Check the server’s analytics settings and storage.') : t(`조회에 실패했습니다. (${response.status})`, `Query failed. (${response.status})`));
      const data: Summary = await response.json();
      if (disposed || controller.signal.aborted) return;
      charts.replaceChildren(...createAnalyticsCharts(data, doc, locale));
      metrics.replaceChildren();
      const cache = data.cacheStatuses;
      const cacheTotal = cache && ['hit', 'miss', 'stale'].every((key) => typeof cache[key] === 'number')
        ? cache.hit + cache.miss + cache.stale : undefined;
      const cacheObserved = data.cacheObserved ?? cacheTotal;
      const cacheWasObserved = cacheObserved !== undefined && cacheObserved > 0;
      const cacheCount = (key: string) => cache?.[key] == null || cacheObserved === undefined ? t('미제공', 'Unavailable') : cacheWasObserved ? cache[key] : t('미관측', 'Not observed');
      const cards: [string, string | number][] = [
        [t('방문 브라우저', 'Visiting browsers'), data.visitors], [t('세션', 'Sessions'), data.sessions], [t('페이지 조회', 'Page views'), data.pageViews],
        [t('API 요청', 'API requests'), data.apiRequests], [t('API 오류율', 'API error rate'), `${(data.apiErrorRate * 100).toFixed(2)}%`],
        [t('평균 처리 시간', 'Average processing time'), `${data.apiAverageMs} ms`], [t('이 프로세스의 누락 이벤트', 'Events dropped by this process'), data.droppedApiEvents],
        [t('캐시 관측 응답', 'Responses with cache observations'), cacheObserved === undefined ? t('미제공', 'Unavailable') : cacheObserved === 0 ? t('미관측', 'Not observed') : cacheObserved],
        [t('기록된 캐시 적중률', 'Observed cache hit rate'), cache?.hit == null || cacheObserved === undefined ? t('미제공', 'Unavailable') : cacheWasObserved ? `${(cache.hit / cacheObserved * 100).toFixed(1)}%` : t('미관측', 'Not observed')],
        [t('캐시 적중', 'Cache hits'), cacheCount('hit')], [t('캐시 미스', 'Cache misses'), cacheCount('miss')], [t('이전 캐시 반환', 'Stale responses'), cacheCount('stale')],
        [t('데이터 조회 실패', 'Data lookup failures'), data.failureKinds ? data.failureKinds.upstream_unavailable ?? 0 : t('미제공', 'Unavailable')], [t('과부하 차단', 'Overload blocks'), data.failureKinds ? data.failureKinds.service_overloaded ?? 0 : t('미제공', 'Unavailable')],
      ];
      for (const [label, value] of cards) {
        const card = doc.createElement('div');
        const heading = doc.createElement('span'); heading.textContent = label;
        const number = doc.createElement('strong'); number.textContent = typeof value === 'number' ? value.toLocaleString(displayLocale) : value;
        card.append(heading, number); metrics.append(card);
      }
      rows('#daily', data.daily.map((d) => [d.day, d.visitors, d.sessions, d.page_views, d.api_requests]));
      rows('#routes', data.routes.map((r) => {
        const outcome = (value: number | undefined) => value == null ? t('미제공', 'Unavailable') : r.cache_observed === 0 ? t('미관측', 'Not observed') : value;
        return [r.route, r.requests, r.errors, r.data_failures ?? '—', r.overload_errors ?? '—', r.unclassified_server_errors ?? '—', r.avg_ms, r.cache_observed == null ? t('미제공', 'Unavailable') : r.cache_observed === 0 ? t('미관측', 'Not observed') : r.cache_observed, outcome(r.cache_hits), outcome(r.cache_misses), outcome(r.stale_responses)];
      }));
      const observations = data.refreshObservations;
      const resourceLabels = [['school_search', t('시간표 학교 검색', 'Timetable school search')], ['timetable', t('시간표', 'Timetable')], ['neis_school_search', t('급식 학교 검색', 'Meal school search')], ['meals', t('급식', 'Meals')]];
      const failureLabels = new Map([['timeout', t('시간 초과', 'Timeout')], ['http', t('HTTP 오류', 'HTTP error')], ['network', t('네트워크 오류', 'Network error')], ['provider_response', t('응답 처리 오류', 'Response processing error')], ['other', t('기타 오류', 'Other error')]]);
      rows('#refresh-observations', observations ? resourceLabels.map(([key, label]) => {
        const entry = observations[key];
        const wait = data.cacheWaitObservations?.[key];
        return [label, entry?.origin === 'timetable' ? t('시간표 조회', 'Timetable request') : entry?.origin === 'calendar' ? t('캘린더 구독', 'Calendar subscription') : '—', entry ? entry.result === 'success' ? t('성공', 'Success') : entry.result === 'not_cached' ? t('응답 수신 · 캐시 저장 불가', 'Response received · not cached') : t('실패', 'Failed') : t('아직 관측 없음', 'No observations yet'), entry ? new Date(entry.observedAt).toLocaleString(displayLocale, { timeZone: 'Asia/Seoul' }) : '—', entry?.lastSuccessAt ? new Date(entry.lastSuccessAt).toLocaleString(displayLocale, { timeZone: 'Asia/Seoul' }) : '—', entry?.lastFailureAt ? new Date(entry.lastFailureAt).toLocaleString(displayLocale, { timeZone: 'Asia/Seoul' }) : '—', typeof entry?.durationMs === 'number' ? `${entry.durationMs.toLocaleString(displayLocale)} ms` : '—', typeof wait?.waitMs === 'number' ? `${wait.waitMs.toLocaleString(displayLocale)} ms` : '—', wait?.observedAt ? new Date(wait.observedAt).toLocaleString(displayLocale, { timeZone: 'Asia/Seoul' }) : '—', entry?.lastFailureKind ? failureLabels.get(entry.lastFailureKind) ?? t('알 수 없는 오류', 'Unknown error') : '—'];
      }) : []);
      refreshTable.hidden = !observations;
      refreshState.textContent = observations ? '' : t('현재 서버에서는 갱신 관측을 제공하지 않습니다.', 'This server does not provide refresh observations.');
      const hourly = data.apiHourly;
      rows('#hourly', (hourly ?? []).map((h) => [h.hour.slice(0, 16).replace('T', ' '), h.requests, h.errors, h.upstream_errors, h.overload_errors]));
      hourlyTable.hidden = !hourly?.length;
      hourlyState.textContent = !hourly ? t('현재 서버에서는 시간대별 통계를 제공하지 않습니다.', 'This server does not provide hourly statistics.') : hourly.length ? '' : t('최근 24시간에 기록된 API 요청이 없습니다.', 'No API requests were recorded in the past 24 hours.');
      const cacheHourly = data.cacheHourly;
      rows('#cache-hourly', (cacheHourly ?? []).map((h) => {
        const outcome = (value: number | null | undefined) => value == null ? t('미제공', 'Unavailable') : h.cache_observed === 0 ? t('미관측', 'Not observed') : value;
        return [h.hour.slice(0, 16).replace('T', ' '), h.cache_observed == null ? t('미제공', 'Unavailable') : h.cache_observed === 0 ? t('미관측', 'Not observed') : h.cache_observed, outcome(h.cache_hits), outcome(h.cache_misses), outcome(h.stale_responses)];
      }));
      cacheHourlyTable.hidden = !cacheHourly?.length;
      cacheHourlyState.textContent = !cacheHourly ? t('현재 서버에서는 선택 기간별 시간대 캐시 지표를 제공하지 않습니다.', 'This server does not provide hourly cache metrics for the selected range.') : cacheHourly.length ? '' : t('선택 기간에 기록된 API 요청이 없습니다.', 'No API requests were recorded in the selected range.');
      results.hidden = false;
      state.textContent = data.pageViews || data.apiRequests ? `${t('조회 완료', 'Query complete')} · ${new Date().toLocaleTimeString(displayLocale)}` : t('선택한 기간에 수집된 이용 기록이 없습니다.', 'No usage was recorded in the selected range.');
    } catch (error) {
      if (!disposed && !controller.signal.aborted) state.textContent = error instanceof Error ? error.message : t('통계를 불러오지 못했습니다.', 'Could not load statistics.');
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
    state.textContent = t('잠겼습니다. 다시 조회하려면 토큰을 입력하세요.', 'Locked. Enter the token to run another query.');
    token.focus();
  }, { signal });

  if (isDocument) window.addEventListener('pagehide', clearCredentialsAndResults, { signal });

  if (historyStatsEnabled && historyForm && historySchool && historyWeek && historyButton && historyState && historyResults) {
    historyForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const adminToken = readToken().trim();
      if (!adminToken) {
        historyState.textContent = t('상단의 관리자 토큰을 먼저 입력해 주세요.', 'Enter the administrator token above first.');
        token.focus();
        return;
      }
      const school = historySchool.value.trim();
      const week = historyWeek.value.trim();
      if (!school) {
        historyState.textContent = t('학교 ID를 입력해 주세요.', 'Enter the school ID.');
        historySchool.focus();
        return;
      }
      if (!week) {
        historyState.textContent = t('주 시작일을 입력해 주세요.', 'Enter the week start date.');
        historyWeek.focus();
        return;
      }
      historyRequest?.abort();
      const controller = new AbortController();
      historyRequest = controller;
      historyButton.disabled = true;
      historyResults.hidden = true;
      historyResults.replaceChildren();
      historyState.textContent = t('이력 통계를 불러오는 중…', 'Loading history statistics…');

      try {
        if (!base && location.hostname.endsWith('.github.io')) throw new Error(t('API가 연결된 배포 주소에서 이용해 주세요.', 'Open the page on a site with API access.'));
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
              ? t('관리자 토큰을 확인해 주세요.', 'Check the administrator token.')
              : response.status === 400
              ? t('조회 조건이 올바르지 않습니다. 학교 ID 및 월요일 날짜(YYYY-MM-DD)를 확인해 주세요.', 'Check the school ID and Monday date (YYYY-MM-DD).')
              : response.status === 503
              ? t('서버의 이력 통계 설정이나 저장소 상태를 확인해 주세요.', 'Check the server’s history settings and storage.')
              : t(`조회에 실패했습니다. (${response.status})`, `Query failed. (${response.status})`)
          );
        }
        const data: HistoryStatsResponse = await response.json();
        if (disposed || controller.signal.aborted) return;

        historyResults.replaceChildren();
        if (!data.observed) {
          const unobservedCard = doc.createElement('div');
          const noticeHeading = doc.createElement('strong');
          noticeHeading.textContent = t('미관측 (유효한 최근 관측 기록 없음)', 'Not observed (no recent observations)');
          const noticeDesc = doc.createElement('p');
          noticeDesc.textContent = t('선택한 학교 및 주차에 대한 최근 30일 이내 관측 기록이 존재하지 않거나 보존 기한이 만료되었습니다.', 'No observations for this school and week were retained in the past 30 days.');
          unobservedCard.append(noticeHeading, noticeDesc);
          if (data.retainedSince) {
            const limitInfo = doc.createElement('p');
            limitInfo.textContent = t(`30일 보존 한계: ${kst(data.retainedSince)} 이후 기록만 반영`, `30-day retention: only records since ${kst(data.retainedSince)}`);
            unobservedCard.append(limitInfo);
          }
          historyResults.append(unobservedCard);
          historyResults.hidden = false;
          historyState.textContent = t('조회 완료 (미관측)', 'Query complete (not observed)');
        } else {
          const metricsContainer = doc.createElement('div');
          metricsContainer.className = 'metrics';

          if (!Number.isInteger(data.totalChanges) || data.totalChanges === null || data.totalChanges < 0) {
            throw new Error(t('서버의 통계 응답이 올바르지 않습니다.', 'The server returned invalid statistics.'));
          }
          const total = data.totalChanges;
          const changeCard = doc.createElement('div');
          const changeLabel = doc.createElement('span');
          changeLabel.textContent = t('보존된 관측 변경', 'Retained observed changes');
          const changeVal = doc.createElement('strong');
          changeVal.textContent = changeCount(total);
          changeCard.append(changeLabel, changeVal);
          metricsContainer.append(changeCard);

          const classCard = doc.createElement('div');
          const classLabel = doc.createElement('span');
          classLabel.textContent = t('영향 학급 수', 'Affected classes');
          const classVal = doc.createElement('strong');
          classVal.textContent = typeof data.affectedClasses === 'number' ? t(`${data.affectedClasses.toLocaleString(displayLocale)}개 학급`, `${data.affectedClasses.toLocaleString(displayLocale)} ${data.affectedClasses === 1 ? 'class' : 'classes'}`) : '—';
          classCard.append(classLabel, classVal);
          metricsContainer.append(classCard);

          if (data.byType) {
            const addedCard = doc.createElement('div');
            const addedLabel = doc.createElement('span');
            addedLabel.textContent = t('추가', 'Added');
            const addedVal = doc.createElement('strong');
            addedVal.textContent = changeCount(data.byType.added ?? 0);
            addedCard.append(addedLabel, addedVal);
            metricsContainer.append(addedCard);

            const modCard = doc.createElement('div');
            const modLabel = doc.createElement('span');
            modLabel.textContent = t('변경', 'Changed');
            const modVal = doc.createElement('strong');
            modVal.textContent = changeCount(data.byType.changed ?? 0);
            modCard.append(modLabel, modVal);
            metricsContainer.append(modCard);

            const delCard = doc.createElement('div');
            const delLabel = doc.createElement('span');
            delLabel.textContent = t('삭제', 'Deleted');
            const delVal = doc.createElement('strong');
            delVal.textContent = changeCount(data.byType.deleted ?? 0);
            delCard.append(delLabel, delVal);
            metricsContainer.append(delCard);
          }

          const infoDiv = doc.createElement('div');
          infoDiv.style.marginTop = '12px';

          if (total === 0) {
            const zeroNotice = doc.createElement('p');
            zeroNotice.textContent = t('저장된 변경 기록 0건 · 비교 횟수와 관측 공백은 알 수 없음', 'No stored changes · comparison count and gaps are unknown');
            infoDiv.append(zeroNotice);
          }

          if (data.lastObservedAt) {
            const obsP = doc.createElement('p');
            obsP.textContent = `${t('마지막 관측 시각 (한국)', 'Last observed (Korea time)')}: ${kst(data.lastObservedAt)}`;
            infoDiv.append(obsP);
          }
          if (data.retainedSince) {
            const retainP = doc.createElement('p');
            retainP.textContent = t(`30일 보존 한계: ${kst(data.retainedSince)} 이후 관측된 변경만 포함`, `30-day retention: only changes observed since ${kst(data.retainedSince)}`);
            infoDiv.append(retainP);
          }
          const noteP = doc.createElement('p');
          noteP.textContent = t('최근 30일 이내에 저장된 관측 변경만 집계하며 수집 사이 변경이나 보존 기한이 지난 변경은 포함되지 않습니다.', 'Only observations retained in the past 30 days are counted. Changes between observations or outside the retention period are excluded.');
          infoDiv.append(noteP);

          historyResults.append(metricsContainer, infoDiv);
          if (data.changesByObservedDay != null) {
            if (!Array.isArray(data.changesByObservedDay) || data.changesByObservedDay.some(item =>
              !item || typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isInteger(item.count) || item.count < 1)) {
              throw new Error(t('서버의 관측일별 통계 응답이 올바르지 않습니다.', 'The server returned invalid daily observation statistics.'));
            }
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = t('관측일별 변경 (한국 시간)', 'Changes by observation date (Korea time)');
            const description = doc.createElement('p');
            description.textContent = t('변경을 발견한 날짜별 건수입니다. 실제 변경 시각이나 관측하지 못한 변경은 알 수 없습니다.', 'Counts use the date a change was observed. Its actual time and unobserved changes are unknown.');
            section.append(heading, description);
            if (!data.changesByObservedDay.length) {
              const empty = doc.createElement('p');
              empty.textContent = t('보존된 관측 변경이 없습니다.', 'No observed changes were retained.');
              section.append(empty);
            } else {
              const list = doc.createElement('ul');
              for (const item of data.changesByObservedDay) {
                const row = doc.createElement('li');
                row.textContent = `${item.date}: ${changeCount(item.count)}`;
                list.append(row);
              }
              section.append(list);
            }
            historyResults.append(section);
          }
          if (data.subjectPeriods !== undefined && data.subjectPeriods !== null) {
            if (!Array.isArray(data.subjectPeriods) || data.subjectPeriods.some(item => !item || typeof item.subject !== 'string' || !item.subject.trim() || !Number.isInteger(item.classPeriods) || item.classPeriods < 1)) {
              throw new Error(t('서버의 과목별 통계 응답이 올바르지 않습니다.', 'The server returned invalid subject statistics.'));
            }
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = t('최근 관측 시간표의 과목별 학급 교시', 'Class periods by subject in the latest observation');
            const description = doc.createElement('p');
            description.textContent = t('학급·날짜·교시별 과목을 한 번씩 집계합니다. 한 교시에 여러 과목이 있으면 각각 포함하며, 제공되지 않은 수업은 포함되지 않습니다.', 'Each subject is counted once per class, date and period. Multiple subjects in a period count separately; missing lessons are excluded.');
            section.append(heading, description);
            if (data.subjectPeriods.length === 0) {
              const empty = doc.createElement('p');
              empty.textContent = t('관측된 과목이 없습니다.', 'No subjects were observed.');
              section.append(empty);
            } else {
              const list = doc.createElement('ul');
              for (const item of data.subjectPeriods) {
                const row = doc.createElement('li');
                row.textContent = t(`${item.subject}: ${item.classPeriods.toLocaleString(displayLocale)}학급 교시`, `${item.subject}: ${item.classPeriods.toLocaleString(displayLocale)} ${item.classPeriods === 1 ? 'class period' : 'class periods'}`);
                list.append(row);
              }
              section.append(list);
            }
            historyResults.append(section);
          }
          if (data.sourceUpdateObservations !== undefined) {
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = t('원본 갱신 시각 관측', 'Observed source updates');
            section.append(heading);
            const stats = data.sourceUpdateObservations;
            if (stats === null) {
              const empty = doc.createElement('p');
              empty.textContent = t('기록된 원본 갱신 시각이 없어 간격을 알 수 없습니다.', 'No source update times were recorded, so the interval is unknown.');
              section.append(empty);
            } else {
              if (!stats || !Number.isInteger(stats.distinctTimestamps) || stats.distinctTimestamps < 1 ||
                  !Number.isInteger(stats.intervalCount) || stats.intervalCount !== stats.distinctTimestamps - 1 ||
                  (stats.intervalCount === 0 ? stats.meanIntervalSeconds !== null :
                    typeof stats.meanIntervalSeconds !== 'number' || !Number.isFinite(stats.meanIntervalSeconds) || stats.meanIntervalSeconds <= 0) ||
                  typeof stats.firstSourceAt !== 'string' || Number.isNaN(Date.parse(stats.firstSourceAt)) ||
                  typeof stats.lastSourceAt !== 'string' || Number.isNaN(Date.parse(stats.lastSourceAt))) {
                throw new Error(t('서버의 원본 갱신 관측 응답이 올바르지 않습니다.', 'The server returned invalid source update observations.'));
              }
              const summary = doc.createElement('p');
              summary.textContent = stats.meanIntervalSeconds === null
                ? t(`서로 다른 원본 시각 ${stats.distinctTimestamps}개 · 간격을 계산하려면 2개 이상 필요합니다.`, `Distinct source timestamps: ${stats.distinctTimestamps} · At least two are needed to calculate an interval.`)
                : t(`서로 다른 원본 시각 ${stats.distinctTimestamps}개 · 관측된 시각 사이 평균 ${(stats.meanIntervalSeconds / 3600).toLocaleString(displayLocale, { maximumFractionDigits: 2 })}시간`, `Distinct source timestamps: ${stats.distinctTimestamps} · Mean observed interval: ${(stats.meanIntervalSeconds / 3600).toLocaleString(displayLocale, { maximumFractionDigits: 2 })} h`);
              section.append(summary);
            }
            const note = doc.createElement('p');
            note.textContent = t('최근 30일에 관측된 원본 표시 시각만 사용합니다. 수집 사이의 갱신이나 원본의 실제 갱신 주기는 알 수 없습니다.', 'Only source timestamps observed in the past 30 days are used. Updates between observations and the source’s actual update cadence are unknown.');
            section.append(note);
            historyResults.append(section);
          }
          if (data.teacherOverlaps !== undefined && data.teacherOverlaps !== null) {
            if (!Array.isArray(data.teacherOverlaps) || data.teacherOverlaps.some(item =>
              !item || typeof item.teacher !== 'string' || !item.teacher.trim() || typeof item.date !== 'string' ||
              !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isInteger(item.period) || item.period < 1 ||
              !Array.isArray(item.classes) || item.classes.length < 2 || item.classes.some(room =>
                !room || !Number.isInteger(room.grade) || room.grade < 1 || !Number.isInteger(room.class) || room.class < 1))) {
              throw new Error(t('서버의 교사 일정 응답이 올바르지 않습니다.', 'The server returned invalid teacher schedule observations.'));
            }
            const section = doc.createElement('section');
            const heading = doc.createElement('h3');
            heading.textContent = t('확인이 필요한 교사 일정 겹침', 'Possible teacher schedule overlaps');
            const description = doc.createElement('p');
            description.textContent = t('같은 이름이 같은 날짜·교시에 여러 학급에 표시된 관측입니다. 합반 수업이나 동명이인일 수 있어 실제 충돌로 확정할 수 없습니다.', 'The same name appeared in multiple classes on the same date and period. This can reflect a joint lesson or a shared name, so check before treating it as a conflict.');
            section.append(heading, description);
            if (data.teacherOverlaps.length === 0) {
              const empty = doc.createElement('p');
              empty.textContent = t('관측된 일정 겹침이 없습니다.', 'No schedule overlaps were observed.');
              section.append(empty);
            } else {
              const list = doc.createElement('ul');
              for (const item of data.teacherOverlaps) {
                const row = doc.createElement('li');
                const classes = item.classes.map(room => t(`${room.grade}학년 ${room.class}반`, `Grade ${room.grade}, class ${room.class}`)).join(', ');
                row.textContent = t(`${item.date} ${item.period}교시 · ${item.teacher} · ${classes}`, `${item.date}, period ${item.period} · ${item.teacher} · ${classes}`);
                list.append(row);
              }
              section.append(list);
            }
            historyResults.append(section);
          }
          historyResults.hidden = false;
          historyState.textContent = `${t('조회 완료', 'Query complete')} · ${new Date().toLocaleTimeString(displayLocale)}`;
        }
      } catch (error) {
        if (!disposed && !controller.signal.aborted) {
          historyState.textContent = error instanceof Error ? error.message : t('이력 통계를 불러오지 못했습니다.', 'Could not load history statistics.');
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
