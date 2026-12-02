export function mountAnalyticsArchive(container: HTMLElement, token: string, base: string): () => void {
  let activeToken = token;
  let current: string | null = null;
  let next: string | null = null;
  let previous: (string | null)[] = [];
  let controller: AbortController | undefined;
  let disposed = false;
  let refreshing = false;
  let timer: number | undefined;
  const title = document.createElement('h2'); title.textContent = '장기 이용 통계';
  const note = document.createElement('p'); note.textContent = '날짜별 페이지 조회와 API 요청·캐시·평균 응답 시간입니다.';
  const status = document.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const results = document.createElement('div');
  const refresh = document.createElement('button'); refresh.type = 'button'; refresh.textContent = '현재 페이지 새로고침';
  const auto = document.createElement('select');
  for (const [value, label] of [['0', '사용 안 함'], ['60', '1분'], ['300', '5분']]) auto.add(new Option(label, value));
  const autoLabel = document.createElement('label');
  autoLabel.append('최신 페이지 자동 갱신 ', auto);
  const back = document.createElement('button'); back.type = 'button'; back.textContent = '이전 페이지'; back.hidden = true;
  const forward = document.createElement('button'); forward.type = 'button'; forward.textContent = '다음 페이지'; forward.hidden = true;
  container.replaceChildren(title, note, refresh, autoLabel, status, results, back, forward);
  async function load(target: string | null = null, direction: 'reset' | 'next' | 'previous' | 'refresh' = 'reset') {
    controller?.abort(); controller = new AbortController(); const request = controller;
    refreshing = true;
    back.disabled = true; forward.disabled = true; refresh.disabled = true; status.textContent = '불러오는 중…';
    const query = new URLSearchParams({ archive: '1', limit: '90' });
    if (target) query.set('before', target);
    try {
      const response = await fetch(`${base}/api/v1/admin/analytics?${query}`, {
        headers: { Authorization: `Bearer ${activeToken}`, Accept: 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(response.status === 401 ? '관리자 토큰을 확인해 주세요.' : '장기 통계를 불러오지 못했습니다.');
      const data = await response.json();
      if (!Array.isArray(data.items) || (data.next_before !== null && typeof data.next_before !== 'string')) throw new Error('통계 응답을 확인하지 못했습니다.');
      if (disposed || request.signal.aborted || controller !== request) return;
      if (direction === 'next') previous.push(current);
      else if (direction === 'previous') previous.pop();
      else if (direction === 'reset') previous = [];
      current = target; next = data.next_before;
      back.hidden = previous.length === 0; forward.hidden = !next;
      results.replaceChildren();
      status.textContent = data.items.length ? `${previous.length + 1}페이지 · ${data.items.length}일` : '보관된 통계가 없습니다.';
      if (!data.items.length) return;
      const table = document.createElement('table');
      const head = document.createElement('thead'); const header = document.createElement('tr');
      for (const label of ['날짜', '페이지 조회', 'API 요청', '오류', '평균 응답 (ms)', '캐시 관측', '적중', '미스', '이전 캐시']) {
        const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; header.append(cell);
      }
      head.append(header); table.append(head); const body = document.createElement('tbody');
      for (const item of data.items) {
        const row = document.createElement('tr');
        for (const value of [item.day, item.page_views, item.api_requests, item.api_errors, item.average_ms, item.cache_observed, item.cache_hits, item.cache_misses, item.cache_stale]) {
          const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
        }
        body.append(row);
      }
      table.append(body); const wrapper = document.createElement('div'); wrapper.className = 'scroll'; wrapper.tabIndex = 0; wrapper.append(table); results.append(wrapper);
    } catch (error) {
      if (!disposed && !request.signal.aborted) status.textContent = error instanceof Error ? error.message : '장기 통계를 불러오지 못했습니다.';
    } finally {
      if (!disposed && controller === request) {
        refreshing = false; back.disabled = false; forward.disabled = false; refresh.disabled = false;
      }
    }
  }
  refresh.addEventListener('click', () => { if (!refreshing) void load(current, 'refresh'); });
  function stopAutoRefresh() { window.clearInterval(timer); }
  auto.addEventListener('change', () => {
    stopAutoRefresh();
    const seconds = Number(auto.value);
    if (seconds !== 60 && seconds !== 300) return;
    timer = window.setInterval(() => {
      if (!disposed && !refreshing && current === null && !document.hidden) void load(null, 'refresh');
    }, seconds * 1_000);
  });
  back.addEventListener('click', () => { if (previous.length) void load(previous[previous.length - 1], 'previous'); });
  forward.addEventListener('click', () => { if (next) void load(next, 'next'); });
  void load();
  return () => { disposed = true; stopAutoRefresh(); controller?.abort(); activeToken = ''; previous = []; next = null; container.replaceChildren(); };
}
