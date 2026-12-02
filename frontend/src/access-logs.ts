import './admin.css';
import './standalone-theme';

interface AccessLogItem {
  id: number;
  timestamp: string;
  client_ip: string;
  method: string;
  route: string;
  school_id: string | null;
  school_name?: string | null;
  grade: string | null;
  class_nm: string | null;
  week: string | null;
  dates: string | null;
  datatype: string | null;
  status: number;
  duration_ms: number;
  cache_status: string | null;
  referrer_origin: string;
  origin_class: 'frontend' | 'external' | 'unknown';
  user_agent?: string | null;
}

interface QueryResponse {
  items: AccessLogItem[];
  next_cursor: string | null;
  limit: number;
  has_more: boolean;
  dropped?: number;
}

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
type Finding = { client_ip: string; kind: string; observed: number; threshold: number; status_group?: string; last_seen?: string };

function formatKst(isoString: string): string {
  if (!isoString) return '';
  return isoString.replace('T', ' ').replace(/\+09:00$/, '');
}

export function mountAccessLogs(root: HTMLElement | Document, getToken?: () => string): () => void {
  const doc = root instanceof Document ? root : root.ownerDocument;
  const win = doc.defaultView;

  const form = root.querySelector<HTMLFormElement>('#filter-form')!;
  const tokenInput = root.querySelector<HTMLInputElement>('#token')!;
  const readToken = getToken ?? (() => tokenInput.value);
  const clientIpInput = root.querySelector<HTMLInputElement>('#filter-client-ip')!;
  const schoolIdInput = root.querySelector<HTMLInputElement>('#filter-school-id')!;
  const gradeInput = root.querySelector<HTMLInputElement>('#filter-grade')!;
  const classInput = root.querySelector<HTMLInputElement>('#filter-class')!;
  const startDayInput = root.querySelector<HTMLInputElement>('#filter-start-day')!;
  const endDayInput = root.querySelector<HTMLInputElement>('#filter-end-day')!;
  const routeInput = root.querySelector<HTMLInputElement>('#filter-route')!;
  const statusInput = root.querySelector<HTMLInputElement>('#filter-status')!;
  const originClassSelect = root.querySelector<HTMLSelectElement>('#filter-origin-class')!;
  const cacheStatusSelect = root.querySelector<HTMLSelectElement>('#filter-cache-status')!;
  const limitInput = root.querySelector<HTMLInputElement>('#filter-limit')!;

  const searchBtn = root.querySelector<HTMLButtonElement>('#search-btn')!;
  const csvBtn = root.querySelector<HTMLButtonElement>('#csv-btn')!;
  const lockBtn = root.querySelector<HTMLButtonElement>('#lock-btn')!;
  const nextBtn = root.querySelector<HTMLButtonElement>('#next-btn')!;
  nextBtn.textContent = '다음 페이지';
  const previousBtn = doc.createElement('button'); previousBtn.type = 'button'; previousBtn.textContent = '이전 페이지'; previousBtn.hidden = true; nextBtn.before(previousBtn);

  const stateEl = root.querySelector<HTMLParagraphElement>('#state')!;
  const resultsSection = root.querySelector<HTMLElement>('#results')!;
  const logsBody = root.querySelector<HTMLTableSectionElement>('#logs-body')!;
  const pageInfo = root.querySelector<HTMLSpanElement>('#page-info')!;
  const anomalySection = root.querySelector<HTMLElement>('#anomaly-review')!;
  const anomalyForm = root.querySelector<HTMLFormElement>('#anomaly-form')!;
  const anomalyWindowInput = root.querySelector<HTMLInputElement>('#anomaly-window')!;
  const anomalyVolumeInput = root.querySelector<HTMLInputElement>('#anomaly-volume')!;
  const anomalyRatioInput = root.querySelector<HTMLInputElement>('#anomaly-ratio')!;
  const anomalySchoolsInput = root.querySelector<HTMLInputElement>('#anomaly-schools')!;
  const anomalyMinimumInput = root.querySelector<HTMLInputElement>('#anomaly-minimum')!;
  const anomalyStatusLimitInput = root.querySelector<HTMLInputElement>('#anomaly-status-limit')!;
  const anomalyState = root.querySelector<HTMLElement>('#anomaly-state')!;
  const anomalyResults = root.querySelector<HTMLElement>('#anomaly-results')!;
  const anomalySubmit = root.querySelector<HTMLButtonElement>('#anomaly-submit')!;
  const anomalyPrevious = doc.createElement('button'); anomalyPrevious.type = 'button'; anomalyPrevious.textContent = '이전 페이지'; anomalyPrevious.hidden = true;
  const anomalyNext = doc.createElement('button'); anomalyNext.type = 'button'; anomalyNext.textContent = '다음 페이지'; anomalyNext.hidden = true;
  anomalyResults.after(anomalyPrevious, anomalyNext);
  anomalySection.hidden = import.meta.env.VITE_ACCESS_ANOMALIES_ENABLED !== '1';

  let disposed = false;
  let anomalyFindings: Finding[] = [];
  let anomalyPage = 0;
  let anomalyController: AbortController | undefined;

  let activeAbortController: AbortController | undefined;
  let nextCursor: string | null = null;
  let currentLoadedCount = 0;
  let currentCursor: string | null = null;
  let previousCursors: (string | null)[] = [];
  let appliedParams: URLSearchParams | undefined;
  const pendingRevokes = new Set<() => void>();

  function isGithubPages(): boolean {
    const loc = win?.location ?? (typeof location !== 'undefined' ? location : undefined);
    return Boolean(loc?.hostname.endsWith('.github.io'));
  }

  function clearAnomalies() {
    anomalyController?.abort();
    anomalyController = undefined;
    anomalySubmit.disabled = false;
    anomalyResults.replaceChildren();
    anomalyFindings = []; anomalyPage = 0; anomalyPrevious.hidden = true; anomalyNext.hidden = true;
    anomalyState.textContent = '';
  }

  function clearLogsState() {
    activeAbortController?.abort();
    activeAbortController = undefined;
    searchBtn.disabled = false;
    csvBtn.disabled = false;
    nextBtn.disabled = false;
    previousBtn.disabled = false;
    nextBtn.hidden = true;
    previousBtn.hidden = true;
    nextCursor = null;
    currentCursor = null;
    previousCursors = [];
    appliedParams = undefined;
    currentLoadedCount = 0;
    resultsSection.hidden = true;
    logsBody.replaceChildren();
    pageInfo.textContent = '';
  }

  function clearAllCredentialsAndResults() {
    clearAnomalies();
    clearLogsState();
    tokenInput.value = '';
  }

  function renderAnomalies() {
    anomalyResults.replaceChildren();
    const kinds: Record<string, string> = { request_volume: '요청 수', error_ratio: '오류 비율', school_scan: '학교 조회 수', status_errors: '상태별 오류 수' };
    for (const item of anomalyFindings.slice(anomalyPage * 25, (anomalyPage + 1) * 25)) {
      const row = doc.createElement('li');
      row.textContent = `${item.client_ip} · ${kinds[item.kind] ?? item.kind}${item.status_group ? ` (${item.status_group})` : ''} · ${item.observed} / 기준 ${item.threshold}`;
      anomalyResults.append(row);
    }
    anomalyPrevious.hidden = anomalyPage === 0;
    anomalyNext.hidden = (anomalyPage + 1) * 25 >= anomalyFindings.length;
    anomalyState.textContent = anomalyFindings.length ? `${anomalyFindings.length}건의 검토 신호 · ${anomalyPage + 1}페이지` : '기준을 초과한 검토 신호가 없습니다.';
  }

  function buildFilterParams(includePagination: boolean = true): URLSearchParams {
    const params = new URLSearchParams();

    const clientIp = clientIpInput.value.trim();
    if (clientIp) params.set('client_ip', clientIp);

    const schoolId = schoolIdInput.value.trim();
    if (schoolId) params.set('school_id', schoolId);

    const grade = gradeInput.value.trim();
    if (grade) params.set('grade', grade);

    const cls = classInput.value.trim();
    if (cls) params.set('class', cls);

    const startDay = startDayInput.value.trim();
    if (startDay) params.set('start_day', startDay);

    const endDay = endDayInput.value.trim();
    if (endDay) params.set('end_day', endDay);

    const route = routeInput.value.trim();
    if (route) params.set('route', route);

    const status = statusInput.value.trim();
    if (status) params.set('status', status);

    const originClass = originClassSelect.value.trim();
    if (originClass) params.set('origin_class', originClass);

    const cacheStatus = cacheStatusSelect.value.trim();
    if (cacheStatus) params.set('cache_status', cacheStatus);

    if (includePagination) {
      const limit = limitInput.value.trim();
      if (limit) params.set('limit', limit);
    }

    return params;
  }

  function renderRows(items: AccessLogItem[], append: boolean) {
    if (!append) {
      logsBody.replaceChildren();
    }

    for (const item of items) {
      const row = doc.createElement('tr');

      const fields: (string | number)[] = [
        formatKst(item.timestamp),
        item.client_ip || '',
        item.method || '',
        item.route || '',
        item.school_name || '-',
        item.school_id ?? '-',
        item.grade ?? '-',
        item.class_nm ?? '-',
        item.week ?? '-',
        item.dates ?? '-',
        item.datatype ?? '-',
        item.status,
        `${item.duration_ms} ms`,
        item.cache_status ?? '-',
        item.referrer_origin || '-',
        item.origin_class || '-',
        item.user_agent || '-',
      ];

      for (const val of fields) {
        const cell = doc.createElement('td');
        cell.textContent = String(val);
        row.append(cell);
      }

      logsBody.append(row);
    }
  }

  async function loadLogs(cursor: string | null = null, direction: 'reset' | 'next' | 'previous' = 'reset') {
    if (disposed) return;
    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;

    searchBtn.disabled = true;
    csvBtn.disabled = true;
    nextBtn.disabled = true;
    previousBtn.disabled = true;

    if (direction === 'reset') {
      resultsSection.hidden = true;
      logsBody.replaceChildren();
      currentLoadedCount = 0;
      nextBtn.hidden = true; previousBtn.hidden = true; nextCursor = null;
      currentCursor = null; previousCursors = []; appliedParams = undefined;
    }
    stateEl.textContent = '접속 로그를 불러오는 중…';

    const token = readToken();
    try {
      if (!base && isGithubPages()) {
        throw new Error('API가 연결된 배포 주소에서 이용해 주세요.');
      }

      if (!token.trim()) {
        throw new Error('관리자 토큰을 입력해 주세요.');
      }

      const params = direction === 'reset' || !appliedParams ? buildFilterParams(true) : new URLSearchParams(appliedParams);
      const requestFilters = new URLSearchParams(params);
      if (cursor) {
        params.set('cursor', cursor);
      }

      const response = await fetch(`${base}/api/v1/admin/access-logs?${params.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('관리자 토큰을 확인해 주세요.');
        } else if (response.status === 503) {
          throw new Error('접속 로그 저장소가 비활성화되어 있거나 상태를 확인해 주세요.');
        } else if (response.status === 400) {
          throw new Error('입력한 조회 조건이 올바르지 않습니다.');
        } else {
          throw new Error(`조회에 실패했습니다. (${response.status})`);
        }
      }

      const data: QueryResponse = await response.json();
      if (disposed || controller.signal.aborted || activeAbortController !== controller || readToken() !== token) return;

      if (direction === 'next') previousCursors.push(currentCursor);
      else if (direction === 'previous') previousCursors.pop();
      else { previousCursors = []; appliedParams = requestFilters; }
      currentCursor = cursor;
      previousBtn.hidden = previousCursors.length === 0;
      renderRows(data.items, false);
      currentLoadedCount = data.items.length;
      nextCursor = data.next_cursor;

      resultsSection.hidden = false;
      pageInfo.textContent = `${previousCursors.length + 1}페이지 · ${currentLoadedCount.toLocaleString('ko-KR')}건${data.dropped ? ` (유실: ${data.dropped}건)` : ''}`;

      if (data.has_more && data.next_cursor) {
        nextBtn.hidden = false;
        nextBtn.disabled = false;
      } else {
        nextBtn.hidden = true;
      }

      stateEl.textContent = data.items.length > 0 || currentLoadedCount > 0
        ? `조회 완료 · ${new Date().toLocaleTimeString('ko-KR')}`
        : '조건에 해당하는 접속 로그가 없습니다.';
    } catch (error) {
      if (!disposed && !controller.signal.aborted && activeAbortController === controller) {
        stateEl.textContent = error instanceof Error ? error.message : '접속 로그를 불러오지 못했습니다.';
      }
    } finally {
      if (!disposed && activeAbortController === controller) {
        activeAbortController = undefined;
        searchBtn.disabled = false;
        csvBtn.disabled = false;
        if (nextCursor) nextBtn.disabled = false;
        previousBtn.disabled = false;
      }
    }
  }

  async function downloadCsv() {
    if (disposed) return;
    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;

    searchBtn.disabled = true;
    csvBtn.disabled = true;
    stateEl.textContent = 'CSV 파일을 생성하여 다운로드하는 중…';

    const token = readToken();
    try {
      if (!base && isGithubPages()) {
        throw new Error('API가 연결된 배포 주소에서 이용해 주세요.');
      }

      if (!token.trim()) {
        throw new Error('관리자 토큰을 입력해 주세요.');
      }

      const params = buildFilterParams(false);
      params.set('format', 'csv');

      const response = await fetch(`${base}/api/v1/admin/access-logs?${params.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/csv, application/json',
        },
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('관리자 토큰을 확인해 주세요.');
        } else if (response.status === 503) {
          throw new Error('접속 로그 저장소가 비활성화되어 있거나 상태를 확인해 주세요.');
        } else if (response.status === 400) {
          throw new Error('입력한 조회 조건이 올바르지 않습니다.');
        } else {
          throw new Error(`CSV 다운로드에 실패했습니다. (${response.status})`);
        }
      }

      const blob = await response.blob();
      if (disposed || controller.signal.aborted || activeAbortController !== controller || readToken() !== token) return;

      const url = URL.createObjectURL(blob);
      const link = doc.createElement('a');
      link.href = url;
      link.download = 'opencigan-access.csv';
      link.style.display = 'none';
      doc.body.append(link);
      link.click();
      link.remove();
      const revoke = () => {
        clearTimeout(revokeTimer);
        pendingRevokes.delete(revoke);
        URL.revokeObjectURL(url);
      };
      const revokeTimer = setTimeout(revoke, 0);
      pendingRevokes.add(revoke);

      stateEl.textContent = `CSV 다운로드 완료 · ${new Date().toLocaleTimeString('ko-KR')}`;
    } catch (error) {
      if (!disposed && !controller.signal.aborted && activeAbortController === controller) {
        stateEl.textContent = error instanceof Error ? error.message : 'CSV 다운로드에 실패했습니다.';
      }
    } finally {
      if (!disposed && activeAbortController === controller) {
        activeAbortController = undefined;
        searchBtn.disabled = false;
        csvBtn.disabled = false;
      }
    }
  }

  const onAdminLock = () => {
    clearAllCredentialsAndResults();
    stateEl.textContent = '';
  };
  const onAnomalyPrevious = () => { if (anomalyPage > 0) { anomalyPage--; renderAnomalies(); } };
  const onAnomalyNext = () => { if ((anomalyPage + 1) * 25 < anomalyFindings.length) { anomalyPage++; renderAnomalies(); } };
  const onAnomalySubmit = (event: Event) => {
    event.preventDefault();
    if (disposed) return;
    clearAnomalies();
    const token = readToken();
    if (!token.trim()) { anomalyState.textContent = '관리자 토큰을 입력해 주세요.'; return; }
    if (!base && isGithubPages()) { anomalyState.textContent = 'API가 연결된 배포 주소에서 이용해 주세요.'; return; }
    const params = new URLSearchParams({
      window_hours: anomalyWindowInput.value,
      max_requests_per_ip: anomalyVolumeInput.value,
      max_error_ratio: anomalyRatioInput.value,
      max_distinct_schools: anomalySchoolsInput.value,
      min_requests: anomalyMinimumInput.value,
    });
    const statusLimit = anomalyStatusLimitInput.value;
    if (statusLimit) params.set('max_status_errors', statusLimit);
    const controller = new AbortController();
    anomalyController = controller;
    anomalySubmit.disabled = true;
    anomalyState.textContent = '검토 중…';
    void (async () => {
      try {
        const response = await fetch(`${base}/api/v1/admin/access-anomalies?${params}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok) throw new Error(response.status === 401 ? '관리자 토큰을 확인해 주세요.' : response.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : response.status === 404 || response.status === 503 ? '이상 조회 검토를 사용할 수 없습니다.' : `검토에 실패했습니다. (${response.status})`);
        const data = await response.json();
        if (disposed || controller.signal.aborted || anomalyController !== controller || readToken() !== token) return;
        if (!Array.isArray(data.findings)) throw new Error('서버의 검토 응답이 올바르지 않습니다.');
        for (const item of data.findings) {
          if (!item || typeof item.client_ip !== 'string' || typeof item.kind !== 'string' || typeof item.observed !== 'number' || typeof item.threshold !== 'number') throw new Error('서버의 검토 응답이 올바르지 않습니다.');
        }
        anomalyFindings = data.findings.sort((a: Finding, b: Finding) => (b.last_seen ?? '').localeCompare(a.last_seen ?? '') || a.client_ip.localeCompare(b.client_ip) || a.kind.localeCompare(b.kind) || (a.status_group ?? '').localeCompare(b.status_group ?? ''));
        anomalyPage = 0; renderAnomalies();
      } catch (error) {
        if (!disposed && !controller.signal.aborted && anomalyController === controller) {
          anomalyResults.replaceChildren();
          anomalyState.textContent = error instanceof Error ? error.message : '검토에 실패했습니다.';
        }
      } finally {
        if (!disposed && anomalyController === controller) {
          anomalyController = undefined;
          anomalySubmit.disabled = false;
        }
      }
    })();
  };
  const onFormSubmit = (event: Event) => {
    event.preventDefault();
    void loadLogs(null);
  };
  const onCsvClick = () => {
    void downloadCsv();
  };
  const onNextClick = () => {
    if (nextCursor) {
      void loadLogs(nextCursor, 'next');
    }
  };
  const onPreviousClick = () => {
    if (previousCursors.length) void loadLogs(previousCursors[previousCursors.length - 1], 'previous');
  };
  const onTokenInput = () => {
    clearAnomalies();
    clearLogsState();
    stateEl.textContent = '토큰이 변경됐어요. 다시 조회해 주세요.';
  };
  const onLockClick = () => {
    clearAllCredentialsAndResults();
    stateEl.textContent = '잠겼습니다. 다시 조회하려면 토큰을 입력하세요.';
    tokenInput.focus();
  };

  win?.addEventListener('pagehide', onAdminLock);
  anomalyPrevious.addEventListener('click', onAnomalyPrevious);
  anomalyNext.addEventListener('click', onAnomalyNext);
  anomalyForm.addEventListener('submit', onAnomalySubmit);
  form.addEventListener('submit', onFormSubmit);
  csvBtn.addEventListener('click', onCsvClick);
  nextBtn.addEventListener('click', onNextClick);
  previousBtn.addEventListener('click', onPreviousClick);
  tokenInput.addEventListener('input', onTokenInput);
  lockBtn.addEventListener('click', onLockClick);

  return () => {
    if (disposed) return;
    disposed = true;
    win?.removeEventListener('pagehide', onAdminLock);
    anomalyPrevious.removeEventListener('click', onAnomalyPrevious);
    anomalyNext.removeEventListener('click', onAnomalyNext);
    anomalyForm.removeEventListener('submit', onAnomalySubmit);
    form.removeEventListener('submit', onFormSubmit);
    csvBtn.removeEventListener('click', onCsvClick);
    nextBtn.removeEventListener('click', onNextClick);
    previousBtn.removeEventListener('click', onPreviousClick);
    tokenInput.removeEventListener('input', onTokenInput);
    lockBtn.removeEventListener('click', onLockClick);
    for (const revoke of [...pendingRevokes]) revoke();
    clearAllCredentialsAndResults();
    stateEl.textContent = '';
    previousBtn.remove();
    anomalyPrevious.remove();
    anomalyNext.remove();
  };
}

if (typeof document !== 'undefined' && document.querySelector('#filter-form')) {
  mountAccessLogs(document);
}

