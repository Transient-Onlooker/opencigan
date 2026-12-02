export interface AnalyticsChartSummary {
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

type Datum = { label: string; values: Array<number | null>; missingLabel?: string };
type Series = { key: string; label: string; color: string };

const SVG = 'http://www.w3.org/2000/svg';
const numberFormat = (locale: 'ko' | 'en') => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ko-KR');
const dateFormat = (locale: 'ko' | 'en') => new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ko-KR', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Seoul' });
const hourFormat = (locale: 'ko' | 'en') => new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' });

function kstDate(day: string, locale: 'ko' | 'en'): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const parsed = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00+09:00`);
  return Number.isNaN(parsed.valueOf()) ? day : dateFormat(locale).format(parsed);
}

function kstHour(hour: string, locale: 'ko' | 'en'): string {
  const parsed = new Date(hour);
  return Number.isNaN(parsed.valueOf()) ? hour : hourFormat(locale).format(parsed);
}

function svgElement(doc: Document, name: string, attributes: Record<string, string> = {}): SVGElement {
  const element = doc.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function makeChart(doc: Document, title: string, description: string, data: Datum[], series: Series[], locale: 'ko' | 'en'): HTMLElement {
  const section = doc.createElement('section');
  section.className = 'admin-chart';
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

  const width = 920;
  const top = 18;
  const left = Math.min(210, Math.max(88, ...data.map((row) => Math.min(200, row.label.length * 8 + 16))));
  const right = 24;
  const rowHeight = Math.max(32, series.length * 18);
  const height = top + Math.max(1, data.length) * rowHeight + 30;
  const chart = svgElement(doc, 'svg', {
    class: 'admin-chart__svg', viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': `${title}. ${description}`,
  });
  const plotWidth = width - left - right;
  const groupHeight = rowHeight / Math.max(1, series.length);
  const maxValue = Math.max(1, ...data.flatMap((row) => row.values.filter((value): value is number => value !== null && Number.isFinite(value))));

  for (let index = 0; index <= 4; index += 1) {
    const x = left + plotWidth * index / 4;
    chart.append(svgElement(doc, 'line', { x1: String(x), y1: String(top), x2: String(x), y2: String(height - 20), class: 'admin-chart__grid' }));
    const tick = svgElement(doc, 'text', { x: String(x), y: String(height - 4), 'text-anchor': 'middle', class: 'admin-chart__tick' });
    tick.textContent = numberFormat(locale).format(maxValue * index / 4);
    chart.append(tick);
  }

  data.forEach((row, rowIndex) => {
    const y = top + rowIndex * rowHeight;
    const label = svgElement(doc, 'text', { x: String(left - 10), y: String(y + rowHeight / 2 + 4), 'text-anchor': 'end', class: 'admin-chart__label' });
    label.textContent = row.label;
    chart.append(label);

    series.forEach((item, seriesIndex) => {
      const value = row.values[seriesIndex];
      const barY = y + seriesIndex * groupHeight + 3;
      if (value === null || !Number.isFinite(value)) {
        const missing = svgElement(doc, 'text', { x: String(left + 4), y: String(barY + groupHeight - 3), class: 'admin-chart__missing' });
        missing.textContent = `${item.label}: ${row.missingLabel ?? (locale === 'en' ? 'No data' : '자료 없음')}`;
        chart.append(missing);
        return;
      }

      const barWidth = Math.max(0, value / maxValue * plotWidth);
      if (value === 0) {
        chart.append(svgElement(doc, 'circle', { cx: String(left), cy: String(barY + (groupHeight - 6) / 2), r: '3', fill: item.color, 'aria-label': `${row.label} ${item.label}: 0` }));
      } else {
        chart.append(svgElement(doc, 'rect', { x: String(left), y: String(barY), width: String(barWidth), height: String(Math.max(2, groupHeight - 6)), rx: '2', fill: item.color, 'aria-label': `${row.label} ${item.label}: ${numberFormat(locale).format(value)}` }));
      }
      const valueLabel = svgElement(doc, 'text', { x: String(Math.min(width - right, left + barWidth + 7)), y: String(barY + groupHeight - 3), class: 'admin-chart__value' });
      valueLabel.textContent = numberFormat(locale).format(value);
      chart.append(valueLabel);
    });
  });

  section.append(heading, legend, chart);
  return section;
}

export function createAnalyticsCharts(summary: AnalyticsChartSummary, doc: Document = document, locale: 'ko' | 'en' = 'ko'): HTMLElement[] {
  const t = (ko: string, en: string) => locale === 'en' ? en : ko;
  const dailySeries: Series[] = [
    { key: 'visitors', label: t('방문 브라우저', 'Visiting browsers'), color: '#2563eb' },
    { key: 'sessions', label: t('세션', 'Sessions'), color: '#7c3aed' },
    { key: 'page_views', label: t('페이지 조회', 'Page views'), color: '#0891b2' },
    { key: 'api_requests', label: t('API 요청', 'API requests'), color: '#ea580c' },
  ];
  const hourlySeries: Series[] = [
    { key: 'requests', label: t('요청', 'Requests'), color: '#2563eb' },
    { key: 'errors', label: t('오류', 'Errors'), color: '#dc2626' },
    { key: 'upstream_errors', label: t('조회 실패', 'Lookup failures'), color: '#ea580c' },
    { key: 'overload_errors', label: t('과부하 차단', 'Overload blocks'), color: '#7c3aed' },
  ];
  const routeSeries: Series[] = [
    { key: 'requests', label: t('요청', 'Requests'), color: '#2563eb' },
    { key: 'errors', label: t('오류', 'Errors'), color: '#dc2626' },
  ];
  const cacheSeries: Series[] = [
    { key: 'cache_hits', label: t('적중', 'Hits'), color: '#16803d' },
    { key: 'cache_misses', label: t('미스', 'Misses'), color: '#2563eb' },
    { key: 'stale_responses', label: t('이전 캐시', 'Stale'), color: '#c2410c' },
  ];
  const toData = (rows: Array<Record<string, unknown>>, labelKey: string, series: Series[], format: (label: string) => string): Datum[] =>
    rows.map((row) => ({
      label: format(String(row[labelKey] ?? '')),
      values: series.map(({ key }) => typeof row[key] === 'number' && Number.isFinite(row[key]) ? row[key] as number : null),
    }));
  const charts: HTMLElement[] = [];

  if (summary.daily) charts.push(makeChart(doc, t('일별 이용', 'Daily usage'), t('날짜별 방문 브라우저, 세션, 페이지 조회, API 요청 수입니다. 자료 누락은 자료 없음으로 표시합니다.', 'Daily browser, session, page view and API request counts. Missing values are shown as unavailable.'), toData(summary.daily, 'day', dailySeries, label => kstDate(label, locale)), dailySeries, locale));
  if (summary.apiHourly) charts.push(makeChart(doc, t('시간별 API 요청', 'Hourly API requests'), t('한국 시간 기준 시간대별 요청과 오류 수입니다. 요청이 없던 시간대는 응답 자료에 포함되지 않습니다.', 'Hourly request and error counts in Korea time. Hours without requests are omitted.'), toData(summary.apiHourly, 'hour', hourlySeries, label => kstHour(label, locale)), hourlySeries, locale));
  if (summary.cacheHourly) {
    const cacheData = summary.cacheHourly.map((row) => ({
      label: kstHour(row.hour, locale),
      values: typeof row.cache_observed === 'number' && row.cache_observed > 0
        ? [row.cache_hits ?? null, row.cache_misses ?? null, row.stale_responses ?? null]
        : cacheSeries.map(() => null),
      missingLabel: row.cache_observed === 0 ? t('미관측', 'Not observed') : t('미제공', 'Unavailable'),
    }));
    charts.push(makeChart(doc, t('시간별 캐시 응답', 'Hourly cache responses'), t('선택한 기간의 시간대별 캐시 응답입니다. 분모는 같은 시간대의 캐시 상태 기록 건수이며, 분모가 0이면 미관측으로 표시합니다.', 'Hourly cache responses for the selected period. A zero observation count is shown as not observed.'), cacheData, cacheSeries, locale));
  } else if (summary.apiHourly) {
    charts.push(makeChart(doc, t('시간별 캐시 응답 (최근 24시간)', 'Hourly cache responses (last 24 hours)'), t('이전 서버의 최근 24시간 자료입니다. 관측 분모는 제공되지 않습니다.', 'Last 24 hours from an older server. Observation counts are unavailable.'), toData(summary.apiHourly, 'hour', cacheSeries, label => kstHour(label, locale)), cacheSeries, locale));
  }
  if (summary.apiHourly) {
    const errors = summary.apiHourly.map((row) => ({ label: kstHour(row.hour, locale), values: [typeof row.requests === 'number' && row.requests > 0 && typeof row.errors === 'number' ? Math.round(row.errors / row.requests * 1000) / 10 : null] }));
    charts.push(makeChart(doc, t('시간별 API 오류율 (%)', 'Hourly API error rate (%)'), t('각 시간의 오류 응답 수를 전체 API 요청 수로 나눈 값입니다.', 'Errors divided by requests for each hour.'), errors, [{ key: 'rate', label: t('오류율 %', 'Error rate %'), color: '#dc2626' }], locale));
  }
  if (summary.routes) charts.push(makeChart(doc, t('API 경로별 이용', 'Usage by API route'), t('경로별 요청과 오류 수입니다. 자료 누락은 0과 구별합니다.', 'Requests and errors per route. Missing data is distinct from zero.'), toData(summary.routes, 'route', routeSeries, (label) => label), routeSeries, locale));
  if (summary.routes) charts.push(makeChart(doc, t('API 경로별 평균 응답 시간 (ms)', 'Average response time by API route (ms)'), t('기록된 요청의 평균 처리 시간입니다.', 'Average processing time of recorded requests.'), toData(summary.routes, 'route', [{ key: 'avg_ms', label: t('평균 ms', 'Average ms'), color: '#7c3aed' }], (label) => label), [{ key: 'avg_ms', label: t('평균 ms', 'Average ms'), color: '#7c3aed' }], locale));
  if (summary.routes) {
    const rates: Series[] = [{ key: 'hit', label: t('적중 %', 'Hits %'), color: '#16803d' }, { key: 'miss', label: t('미스 %', 'Misses %'), color: '#2563eb' }, { key: 'stale', label: t('이전 캐시 %', 'Stale %'), color: '#c2410c' }];
    const rows = summary.routes.map((route) => {
      const denominator = route.cache_observed;
      const ratio = (value: number | null | undefined) => typeof denominator === 'number' && denominator > 0 && typeof value === 'number' ? Math.round(value / denominator * 1000) / 10 : null;
      return { label: route.route, values: [ratio(route.cache_hits), ratio(route.cache_misses), ratio(route.stale_responses)], missingLabel: denominator === 0 ? t('미관측', 'Not observed') : denominator == null ? t('미제공', 'Unavailable') : t('자료 없음', 'No data') };
    });
    charts.push(makeChart(doc, t('API 경로별 캐시 비율 (%)', 'Cache rates by API route (%)'), t('분모는 캐시 상태가 기록된 응답 수이며, 분모가 0이면 미관측으로 표시합니다.', 'Rates use responses with recorded cache status. A zero observation count is shown as not observed.'), rows, rates, locale));
  }
  return charts;
}
