export interface AnalyticsChartSummary {
  periodDays?: number;
  daily?: Array<{
    day: string;
    visitors?: number | null;
    sessions?: number | null;
    page_views?: number | null;
    api_requests?: number | null;
  }>;
  apiHourly?: Array<{
    hour: string;
    requests?: number | null;
    errors?: number | null;
    upstream_errors?: number | null;
    overload_errors?: number | null;
    cache_hits?: number | null;
    cache_misses?: number | null;
    stale_responses?: number | null;
  }>;
  cacheHourly?: Array<{
    hour: string;
    cache_observed?: number | null;
    cache_hits?: number | null;
    cache_misses?: number | null;
    stale_responses?: number | null;
  }>;
  routes?: Array<{
    route: string;
    requests?: number | null;
    errors?: number | null;
    data_failures?: number | null;
    overload_errors?: number | null;
    unclassified_server_errors?: number | null;
    avg_ms?: number | null;
    cache_observed?: number | null;
    cache_hits?: number | null;
    cache_misses?: number | null;
    stale_responses?: number | null;
  }>;
}

type Datum = { label: string; values: Array<number | null>; missingLabel?: string; detail?: string; seriesDetails?: string[] };
type Series = { key: string; label: string; color: string };

const SVG = 'http://www.w3.org/2000/svg';
const numberFormat = new Intl.NumberFormat('ko-KR');
const dateFormat = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Seoul' });
const hourFormat = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' });
const fullKstFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' });

function kstInterval(hour: string): string {
  const start = new Date(hour);
  if (Number.isNaN(start.valueOf())) return hour;
  return `${fullKstFormat.format(start)}–${fullKstFormat.format(new Date(start.valueOf() + 3600000))} KST`;
}

function integerTickStep(maxValue: number): number {
  const roughStep = maxValue / 4;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, roughStep)));
  const normalized = roughStep / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return nice * magnitude;
}

function kstDate(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const parsed = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00+09:00`);
  return Number.isNaN(parsed.valueOf()) ? day : dateFormat.format(parsed);
}

function kstHour(hour: string): string {
  const parsed = new Date(hour);
  return Number.isNaN(parsed.valueOf()) ? hour : hourFormat.format(parsed);
}

function svgElement(doc: Document, name: string, attributes: Record<string, string> = {}): SVGElement {
  const element = doc.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function makeChart(doc: Document, title: string, description: string, allData: Datum[], series: Series[], timeAxis = false, end = allData.length, chartWidth = 600): HTMLElement {
  const width = Math.max(240, Math.min(660, Math.round(chartWidth)));
  const pageSize = timeAxis ? Math.max(6, Math.min(24, Math.floor((width - 82) / (series.length * 4 + 5)))) : 24;
  const start = timeAxis ? Math.max(0, end - pageSize) : 0;
  const data = timeAxis ? allData.slice(start, end) : allData;
  const section = doc.createElement('section');
  section.className = 'admin-chart';
  section.tabIndex = 0;
  const heading = doc.createElement('h3');
  heading.className = 'admin-chart__heading';
  heading.textContent = title;
  const legend = doc.createElement('ul');
  legend.className = 'admin-chart__legend';

  for (const item of series) {
    const entry = doc.createElement('li');
    const swatch = doc.createElement('span');
    swatch.className = 'admin-chart__swatch';
    swatch.style.backgroundColor = item.color;
    swatch.setAttribute('aria-hidden', 'true');
    const label = doc.createElement('span');
    label.textContent = item.label;
    entry.append(swatch, label);
    legend.append(entry);
  }

  const height = timeAxis ? 280 : 260;
  const top = 22;
  const right = 34;
  const bottom = 42;
  const left = timeAxis ? 48 : Math.min(width * 0.4, 210, Math.max(88, ...data.map((row) => Math.min(200, row.label.length * 8 + 16))));
  const chart = svgElement(doc, 'svg', {
    class: `admin-chart__svg${timeAxis ? ' admin-chart__svg--time' : ''}`, viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': `${title}. ${description}`,
  });
  chart.setAttribute('role', 'group');
  const maxValue = Math.max(1, ...data.flatMap((row) => row.values.filter((value): value is number => value !== null && Number.isFinite(value))));
  const tickStep = integerTickStep(maxValue);
  const tickMaximum = Math.ceil(maxValue / tickStep) * tickStep;
  const tickCount = tickMaximum / tickStep;
  const tooltip = doc.createElement('div');
  tooltip.className = 'admin-chart__tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  const hideTooltip = () => { tooltip.hidden = true; tooltip.textContent = ''; };
  const showTooltip = (target: SVGElement, text: string, x?: number, y?: number) => {
    tooltip.textContent = text;
    tooltip.hidden = false;
    const bounds = target.getBoundingClientRect();
    const viewportWidth = doc.defaultView?.innerWidth ?? 1024;
    const viewportHeight = doc.defaultView?.innerHeight ?? 768;
    const tooltipBounds = tooltip.getBoundingClientRect();
    const left = x ?? bounds.left;
    const preferredTop = y ?? bounds.bottom + 8;
    const top = preferredTop + tooltipBounds.height <= viewportHeight - 8 ? preferredTop : bounds.top - tooltipBounds.height - 8;
    tooltip.style.left = `${Math.max(8, Math.min(left, viewportWidth - tooltipBounds.width - 8))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(top, viewportHeight - tooltipBounds.height - 8))}px`;
  };
  const addDetail = (mark: SVGElement, text: string) => {
    mark.setAttribute('tabindex', '0');
    mark.setAttribute('role', 'button');
    mark.setAttribute('aria-label', text);
    mark.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') showTooltip(mark, text, event.clientX + 12, event.clientY + 12); });
    mark.addEventListener('pointermove', (event) => { if (event.pointerType === 'mouse') showTooltip(mark, text, event.clientX + 12, event.clientY + 12); });
    mark.addEventListener('pointerleave', hideTooltip);
    mark.addEventListener('focus', () => showTooltip(mark, text));
    mark.addEventListener('blur', hideTooltip);
    mark.addEventListener('click', () => showTooltip(mark, text));
    mark.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideTooltip();
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showTooltip(mark, text);
      }
    });
  };

  if (timeAxis) {
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const groupWidth = plotWidth / Math.max(1, data.length);
    const slotWidth = Math.min(14, (groupWidth - 4) / Math.max(1, series.length));
    const markWidth = slotWidth - 2;
    const labelInterval = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(plotWidth / 85))));

    for (let tickIndex = 0; tickIndex <= tickCount; tickIndex += 1) {
      const y = top + plotHeight * tickIndex / tickCount;
      chart.append(svgElement(doc, 'line', { x1: String(left), y1: String(y), x2: String(width - right), y2: String(y), class: 'admin-chart__grid' }));
      const tick = svgElement(doc, 'text', { x: String(left - 8), y: String(y + 4), 'text-anchor': 'end', class: 'admin-chart__tick' });
      tick.textContent = numberFormat.format(tickMaximum - tickStep * tickIndex);
      chart.append(tick);
    }

    data.forEach((row, rowIndex) => {
      const center = left + groupWidth * (rowIndex + 0.5);
      const lastRow = data.length - 1;
      if (rowIndex === lastRow || (rowIndex % labelInterval === 0 && (lastRow - rowIndex) * groupWidth >= 60)) {
        const label = svgElement(doc, 'text', { x: String(center), y: String(height - 14), 'text-anchor': 'middle', class: 'admin-chart__label' });
        label.textContent = row.label;
        chart.append(label);
      }

      const groupStart = center - series.length * slotWidth / 2;
      series.forEach((item, seriesIndex) => {
        const value = row.values[seriesIndex];
        const x = groupStart + seriesIndex * slotWidth + 1;
        const detail = `${row.detail ?? row.label} · ${row.seriesDetails?.[seriesIndex] ?? `${item.label} · ${value === null || !Number.isFinite(value) ? row.missingLabel ?? '자료 없음' : numberFormat.format(value)}`}`;
        if (value === null || !Number.isFinite(value)) {
          const missing = svgElement(doc, 'rect', { x: String(x), y: String(top + plotHeight - 2), width: String(markWidth), height: '4', fill: item.color, opacity: '0.45' });
          addDetail(missing, detail); chart.append(missing);
          return;
        }

        const barHeight = value / tickMaximum * plotHeight;
        if (value === 0) {
          const mark = svgElement(doc, 'circle', { cx: String(x + markWidth / 2), cy: String(top + plotHeight), r: String(Math.min(5, markWidth / 2)), fill: item.color });
          addDetail(mark, detail);
          const hint = svgElement(doc, 'title'); hint.textContent = `${row.label} ${item.label}: 0`; mark.append(hint); chart.append(mark);
        } else {
          const text = `${row.label} ${item.label}: ${numberFormat.format(value)}`;
          const bar = svgElement(doc, 'rect', { x: String(x), y: String(top + plotHeight - barHeight), width: String(markWidth), height: String(barHeight), fill: item.color });
          addDetail(bar, detail);
          const hint = svgElement(doc, 'title'); hint.textContent = text; bar.append(hint); chart.append(bar);
        }
      });
    });
  } else {
    const plotWidth = width - left - right;
    const rowHeight = Math.max(36, series.length * 14);
    const chartHeight = top + Math.max(1, data.length) * rowHeight + bottom;
    chart.setAttribute('viewBox', `0 0 ${width} ${chartHeight}`);
    const groupHeight = rowHeight / Math.max(1, series.length);

  for (let index = 0; index <= tickCount; index += 1) {
    const x = left + plotWidth * index / tickCount;
    chart.append(svgElement(doc, 'line', { x1: String(x), y1: String(top), x2: String(x), y2: String(chartHeight - 20), class: 'admin-chart__grid' }));
    const tick = svgElement(doc, 'text', { x: String(x), y: String(chartHeight - 4), 'text-anchor': 'middle', class: 'admin-chart__tick' });
    tick.textContent = numberFormat.format(tickStep * index);
    chart.append(tick);
  }

  data.forEach((row, rowIndex) => {
    const y = top + rowIndex * rowHeight;
    const label = svgElement(doc, 'text', { x: String(left - 10), y: String(y + rowHeight / 2 + 4), 'text-anchor': 'end', class: 'admin-chart__label' });
    const maxLabelCharacters = Math.max(8, Math.floor((left - 20) / 7));
    label.textContent = row.label.length > maxLabelCharacters ? `${row.label.slice(0, maxLabelCharacters - 1)}…` : row.label;
    if (label.textContent !== row.label) addDetail(label, row.label);
    chart.append(label);

    series.forEach((item, seriesIndex) => {
      const value = row.values[seriesIndex];
      const barY = y + seriesIndex * groupHeight + 1;
      const detail = `${row.detail ?? row.label} · ${row.seriesDetails?.[seriesIndex] ?? `${item.label} · ${value === null || !Number.isFinite(value) ? row.missingLabel ?? '자료 없음' : `${numberFormat.format(value)}${title.includes('(%)') ? '%' : title.includes('(ms)') ? ' ms' : ''}`}`}`;
      if (value === null || !Number.isFinite(value)) {
        const missing = svgElement(doc, 'text', { x: String(left + 6), y: String(barY + groupHeight / 2 + 4), class: 'admin-chart__missing' });
        missing.textContent = row.missingLabel ?? '자료 없음';
        addDetail(missing, detail);
        chart.append(missing);
        return;
      }

      const barWidth = Math.max(0, value / tickMaximum * plotWidth);
      if (value === 0) {
        const zero = svgElement(doc, 'text', { x: String(left + 6), y: String(barY + groupHeight / 2 + 4), class: 'admin-chart__zero', fill: item.color, 'font-size': '12' });
        zero.textContent = '0';
        addDetail(zero, detail);
        chart.append(zero);
      } else {
        const bar = svgElement(doc, 'rect', { x: String(left), y: String(barY), width: String(barWidth), height: String(Math.max(6, groupHeight - 4)), rx: '2', fill: item.color });
        addDetail(bar, detail);
        chart.append(bar);
      }
    });
  });
  }

  section.append(heading, legend, chart, tooltip);
  if (timeAxis && allData.length > pageSize) {
    const controls = doc.createElement('nav');
    controls.setAttribute('aria-label', `${title} 기간 선택`);
    const previous = doc.createElement('button'); previous.type = 'button'; previous.textContent = '이전 기간'; previous.disabled = start === 0;
    const next = doc.createElement('button'); next.type = 'button'; next.textContent = '다음 기간'; next.disabled = end === allData.length;
    const status = doc.createElement('span'); status.textContent = ` ${start + 1}–${end} / ${allData.length} `;
    const move = (newEnd: number, focus: 'previous' | 'next') => {
      observer?.disconnect();
      const replacement = makeChart(doc, title, description, allData, series, true, newEnd, width);
      section.replaceWith(replacement);
      const buttons = replacement.querySelectorAll<HTMLButtonElement>('nav button');
      const preferred = focus === 'previous' ? buttons[0] : buttons[1];
      const alternative = focus === 'previous' ? buttons[1] : buttons[0];
      (preferred?.disabled ? alternative : preferred)?.focus();
    };
    previous.addEventListener('click', () => move(start, 'previous'));
    next.addEventListener('click', () => move(Math.min(allData.length, end + pageSize), 'next'));
    controls.append(previous, status, next); section.append(controls);
  }
  const ResizeObserverClass = doc.defaultView?.ResizeObserver;
  const observer = ResizeObserverClass ? new ResizeObserverClass((entries) => {
    const available = Math.max(240, Math.min(660, Math.round(entries[0].contentRect.width)));
    if (Math.abs(available - width) < 2 || !section.isConnected) return;
    observer?.disconnect();
    const focused = section.contains(doc.activeElement);
    const replacement = makeChart(doc, title, description, allData, series, timeAxis, end, available);
    section.replaceWith(replacement);
    if (focused) replacement.focus();
  }) : undefined;
  observer?.observe(section);
  return section;
}

export function createAnalyticsCharts(summary: AnalyticsChartSummary, doc: Document = document): HTMLElement[] {
  const dailySeries: Series[] = [
    { key: 'visitors', label: '방문 브라우저', color: '#2563eb' },
    { key: 'sessions', label: '세션', color: '#7c3aed' },
    { key: 'page_views', label: '페이지 조회', color: '#0891b2' },
    { key: 'api_requests', label: 'API 요청', color: '#ea580c' },
  ];
  const hourlySeries: Series[] = [
    { key: 'requests', label: '요청', color: '#2563eb' },
    { key: 'errors', label: '오류', color: '#dc2626' },
    { key: 'upstream_errors', label: '조회 실패', color: '#ea580c' },
    { key: 'overload_errors', label: '과부하 차단', color: '#7c3aed' },
  ];
  const routeSeries: Series[] = [
    { key: 'requests', label: '요청', color: '#2563eb' },
    { key: 'errors', label: '오류', color: '#dc2626' },
  ];
  const cacheSeries: Series[] = [
    { key: 'cache_hits', label: '적중', color: '#16803d' },
    { key: 'cache_misses', label: '미스', color: '#2563eb' },
    { key: 'stale_responses', label: '이전 캐시', color: '#c2410c' },
  ];
  const routeDetail = (route: string) => summary.periodDays ? `${route} · 최근 ${summary.periodDays}일` : route;
  const toData = (rows: Array<Record<string, unknown>>, labelKey: string, series: Series[], format: (label: string) => string): Datum[] =>
    rows.map((row) => ({
      label: format(String(row[labelKey] ?? '')),
      detail: labelKey === 'day' ? `${String(row[labelKey] ?? '')} 00:00–24:00 KST`
        : labelKey === 'route' ? routeDetail(String(row[labelKey] ?? '')) : kstInterval(String(row[labelKey] ?? '')),
      values: series.map(({ key }) => typeof row[key] === 'number' && Number.isFinite(row[key]) ? row[key] as number : null),
    }));
  const charts: HTMLElement[] = [];

  if (summary.daily) charts.push(makeChart(doc, '일별 이용', '날짜별 방문 브라우저, 세션, 페이지 조회, API 요청 수입니다. 자료 누락은 자료 없음으로 표시합니다.', toData(summary.daily, 'day', dailySeries, kstDate), dailySeries, true));
  if (summary.apiHourly) charts.push(makeChart(doc, '시간별 API 요청', '한국 시간 기준 시간대별 요청과 오류 수입니다. 요청이 없던 시간대는 응답 자료에 포함되지 않습니다.', toData(summary.apiHourly, 'hour', hourlySeries, kstHour), hourlySeries, true));
  if (summary.cacheHourly) {
    const cacheData = summary.cacheHourly.map((row) => ({
      label: kstHour(row.hour),
      detail: kstInterval(row.hour),
      values: typeof row.cache_observed === 'number' && row.cache_observed > 0
        ? [row.cache_hits ?? null, row.cache_misses ?? null, row.stale_responses ?? null]
        : cacheSeries.map(() => null),
      missingLabel: row.cache_observed === 0 ? '미관측' : '미제공',
    }));
    charts.push(makeChart(doc, '시간별 시간표 캐시 응답', '선택한 기간의 시간대별 시간표 캐시 응답입니다. 분모는 같은 시간대의 시간표 캐시 상태 기록 건수이며, 분모가 0이면 미관측으로 표시합니다.', cacheData, cacheSeries, true));
  } else if (summary.apiHourly) {
    charts.push(makeChart(doc, '시간별 캐시 응답 (최근 24시간)', '이전 서버의 최근 24시간 자료입니다. 관측 분모는 제공되지 않습니다.', toData(summary.apiHourly, 'hour', cacheSeries, kstHour), cacheSeries, true));
  }
  if (summary.apiHourly) {
    const errors = summary.apiHourly.map((row) => ({ label: kstHour(row.hour), detail: kstInterval(row.hour), seriesDetails: [`오류 ${row.errors ?? '자료 없음'} / 요청 ${row.requests ?? '자료 없음'}건 · ${typeof row.errors === 'number' && typeof row.requests === 'number' && row.requests > 0 ? `${Math.round(row.errors / row.requests * 1000) / 10}%` : '자료 없음'}`], values: [typeof row.requests === 'number' && row.requests > 0 && typeof row.errors === 'number' ? Math.round(row.errors / row.requests * 1000) / 10 : null] }));
    charts.push(makeChart(doc, '시간별 API 오류율 (%)', '각 시간의 오류 응답 수를 전체 API 요청 수로 나눈 값입니다.', errors, [{ key: 'rate', label: '오류율 %', color: '#dc2626' }], true));
  }
  if (summary.routes) charts.push(makeChart(doc, 'API 경로별 이용', '경로별 요청과 오류 수입니다. 자료 누락은 0과 구별합니다.', toData(summary.routes, 'route', routeSeries, (label) => label), routeSeries));
  if (summary.routes) charts.push(makeChart(doc, 'API 경로별 평균 응답 시간 (ms)', '기록된 요청의 평균 처리 시간입니다.', toData(summary.routes, 'route', [{ key: 'avg_ms', label: '평균 ms', color: '#7c3aed' }], (label) => label), [{ key: 'avg_ms', label: '평균 ms', color: '#7c3aed' }]));
  if (summary.routes) {
    const rates: Series[] = [{ key: 'hit', label: '적중 %', color: '#16803d' }, { key: 'miss', label: '미스 %', color: '#2563eb' }, { key: 'stale', label: '이전 캐시 %', color: '#c2410c' }];
    const rows = summary.routes.map((route) => {
      const denominator = route.cache_observed;
      const ratio = (value: number | null | undefined) => typeof denominator === 'number' && denominator > 0 && typeof value === 'number' ? Math.round(value / denominator * 1000) / 10 : null;
      const ratioDetail = (name: string, value: number | null | undefined) => `${name} ${value ?? '자료 없음'}건 / 관측 ${denominator ?? '미제공'}건 · ${ratio(value) === null ? denominator === 0 ? '미관측' : '미제공' : `${ratio(value)}%`}`;
      return { label: route.route, detail: routeDetail(route.route), seriesDetails: [ratioDetail('적중', route.cache_hits), ratioDetail('미스', route.cache_misses), ratioDetail('이전 캐시', route.stale_responses)], values: [ratio(route.cache_hits), ratio(route.cache_misses), ratio(route.stale_responses)], missingLabel: denominator === 0 ? '미관측' : denominator == null ? '미제공' : '자료 없음' };
    });
    charts.push(makeChart(doc, 'API 경로별 캐시 비율 (%)', '분모는 캐시 상태가 기록된 응답 수이며, 분모가 0이면 미관측으로 표시합니다.', rows, rates));
  }
  return charts;
}
