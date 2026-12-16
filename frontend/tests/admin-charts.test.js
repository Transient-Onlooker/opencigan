import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

class Element {
  constructor(name) {
    this.name = name;
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.textContent = '';
    this.listeners = {};
  }
  append(...elements) { this.children.push(...elements); }
  addEventListener(name, callback) { (this.listeners[name] ??= []).push(callback); }
  dispatch(name, event = {}) { for (const callback of this.listeners[name] ?? []) callback(event); }
  getBoundingClientRect() { return { left: 10, top: 10, bottom: 20, width: 20, height: 10 }; }
  setAttribute(name, value) { this.attributes[name] = value; }
  get className() { return this.attributes.class ?? ''; }
  set className(value) { this.attributes.class = value; }
}

async function chartApi() {
  const source = await readFile(new URL('../src/admin-charts.ts', import.meta.url), 'utf8');
  const context = {
    exports: {},
    document: { createElement: (name) => new Element(name), createElementNS: (_namespace, name) => new Element(name), defaultView: { innerWidth: 390, innerHeight: 844 } },
    Intl, Date, Math, Number, String, Object,
  };
  runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), context);
  return { create: context.exports.createAnalyticsCharts, doc: context.document };
}

function descendants(element, name, output = []) {
  if (element.name === name) output.push(element);
  for (const child of element.children) descendants(child, name, output);
  return output;
}

test('builds labelled, colored SVG charts with Korea-local date and hour labels', async () => {
  const { create, doc } = await chartApi();
  const charts = create({
    daily: [{ day: '2026-11-18', visitors: 4, sessions: 3, page_views: 8, api_requests: 2 }],
    apiHourly: [{ hour: '2026-11-18T11:00:00+09:00', requests: 2, errors: 1, upstream_errors: 1, overload_errors: 0 }],
    cacheHourly: [{ hour: '2026-11-18T11:00:00+09:00', cache_observed: 1, cache_hits: 1, cache_misses: 0, stale_responses: 0 }],
    routes: [{ route: '/api/v1/<img>', requests: 2, errors: 0 }],
  }, doc);

  assert.equal(charts.length, 7);
  const svgs = charts.map((chart) => descendants(chart, 'svg')[0]);
  assert.equal(svgs.length, 7);
  assert.ok(svgs.every((svg) => svg.attributes.role === 'group'));
  assert.match(svgs[0].attributes['aria-label'], /일별 이용/);
  assert.ok(descendants(svgs[0], 'rect').some((bar) => bar.attributes.fill === '#2563eb'));
  assert.match(descendants(svgs[0], 'text').map((node) => node.textContent).join(' '), /11\. 18\./);
  assert.match(descendants(svgs[1], 'text').map((node) => node.textContent).join(' '), /11\. 18\..*11시/);
  assert.equal(descendants(svgs[4], 'text').some((node) => node.textContent === '/api/v1/<img>'), true);
  assert.equal(descendants(svgs[4], 'rect').length, 1);
  assert.equal(descendants(svgs[4], 'text').filter(node => node.className === 'admin-chart__zero').length, 1);
});

test('cache percentages use only responses with recorded cache status', async () => {
  const { create, doc } = await chartApi();
  const charts = create({ routes: [{ route: '/recorded', requests: 20, errors: 0, cache_observed: 10, cache_hits: 6, cache_misses: 3, stale_responses: 1 }, { route: '/missing', requests: 4, errors: 0 }] }, doc);
  const details = [...descendants(charts[2], 'rect'), ...descendants(charts[2], 'circle')].map((node) => node.attributes['aria-label']);
  assert.ok(details.some((value) => value.includes('60')));
  assert.ok(details.some((value) => value.includes('30')));
  assert.ok(details.some((value) => value.includes('10')));
  assert.ok(descendants(charts[2], 'text').some(node => node.textContent === '미제공' && node.attributes['aria-label']?.includes('미제공')));
});

test('shows missing values separately from zero and handles empty/zero denominators safely', async () => {
  const { create, doc } = await chartApi();
  const [hourly, , , routes] = create({
    apiHourly: [{ hour: '2026-11-18T11:00:00+09:00', requests: 0, errors: null }],
    cacheHourly: [{ hour: '2026-11-18T11:00:00+09:00', cache_observed: 0, cache_hits: 0, cache_misses: 0, stale_responses: 0 }],
    routes: [{ route: '/empty', requests: 0, errors: 0 }],
  }, doc);
  const hourlySvg = descendants(hourly, 'svg')[0];
  const routesSvg = descendants(routes, 'svg')[0];

  assert.ok(descendants(hourlySvg, 'circle').length >= 1, 'zero has a visible baseline marker');
  assert.ok([...descendants(hourlySvg, 'rect'), ...descendants(hourlySvg, 'circle'), ...descendants(hourlySvg, 'line')].some((node) => node.attributes['aria-label']?.includes('자료 없음')), [...descendants(hourlySvg, 'rect'), ...descendants(hourlySvg, 'circle'), ...descendants(hourlySvg, 'line')].map((node) => node.attributes['aria-label']).join(' | '));
  assert.ok(descendants(routesSvg, 'text').some(node => node.className === 'admin-chart__zero' && node.textContent === '0'));
  assert.ok(descendants(routesSvg, 'rect').length === 0, 'zero denominator does not create invalid-width bars');
  assert.ok(descendants(routesSvg, 'text').some((node) => node.textContent === '0'));
});

test('hourly cache charts distinguish observed zero outcomes from no cache observations', async () => {
  const { create, doc } = await chartApi();
  const charts = create({ cacheHourly: [
    { hour: '2026-11-18T10:00:00+09:00', requests: 1, cache_observed: 1, cache_hits: 1, cache_misses: 0, stale_responses: 0 },
    { hour: '2026-11-18T11:00:00+09:00', requests: 2, cache_observed: 0, cache_hits: 0, cache_misses: 0, stale_responses: 0 },
  ] }, doc);
  const cacheSvg = descendants(charts[0], 'svg')[0];
  const labels = [...descendants(cacheSvg, 'rect'), ...descendants(cacheSvg, 'circle'), ...descendants(cacheSvg, 'line')].map((node) => node.attributes['aria-label']);

  assert.ok(descendants(cacheSvg, 'circle').some((circle) => circle.attributes['aria-label']?.includes('미스 · 0')));
  assert.ok(labels.some((value) => value?.includes('적중 · 미관측')));
  assert.ok(labels.some((value) => value?.includes('미스 · 미관측')));
});

test('time-series charts keep a fixed height and thin labels for longer ranges', async () => {
  const { create, doc } = await chartApi();
  const rows = Array.from({ length: 48 }, (_, index) => ({
    hour: `2026-11-18T${String(index % 24).padStart(2, '0')}:00:00+09:00`,
    requests: index + 1,
    errors: 0,
    upstream_errors: 0,
    overload_errors: 0,
  }));
  const [chart] = create({ apiHourly: rows }, doc);
  const svg = descendants(chart, 'svg')[0];
  const timeLabels = descendants(svg, 'text').filter((node) => /시$/.test(node.textContent));

  assert.match(svg.attributes.viewBox, /^0 0 \d+ 280$/);
  assert.ok(timeLabels.length <= 7, 'long ranges show at most seven time labels');
  assert.equal(descendants(svg, 'rect').length, 24, 'the visible range stays bounded');
  assert.equal(descendants(chart, 'nav').length, 1, 'earlier periods remain accessible');
  const markers = [...descendants(svg, 'rect'), ...descendants(svg, 'circle')].map(({ attributes }) => {
    const center = Number(attributes.cx);
    const radius = Number(attributes.r);
    return attributes.cx === undefined
      ? [Number(attributes.x), Number(attributes.x) + Number(attributes.width)]
      : [center - radius, center + radius];
  }).sort((a, b) => a[0] - b[0]);
  assert.ok(markers.every(([left], index) => index === 0 || left > markers[index - 1][1]));
});

test('omits a chart only when its response field is absent and renders present empty arrays safely', async () => {
  const { create, doc } = await chartApi();
  assert.equal(create({ daily: [] }, doc).length, 1);
  assert.equal(create({}, doc).length, 0);
  assert.doesNotThrow(() => create({ daily: [], apiHourly: [], routes: [] }, doc));
});

test('uses readable integer count ticks and focusable details for dense route charts', async () => {
  const { create, doc } = await chartApi();
  const [usage, , rates] = create({ routes: [
    { route: '/api/v1/a-very-long-route-name', requests: 4889, errors: 0, cache_observed: 10, cache_hits: 10, cache_misses: 0, stale_responses: 0 },
    { route: '/api/v1/not-observed', requests: 0, errors: 0, cache_observed: 0, cache_hits: 0, cache_misses: 0, stale_responses: 0 },
    { route: '/api/v1/unprovided', requests: 2, errors: null, cache_observed: null, cache_hits: null, cache_misses: null, stale_responses: null },
  ] }, doc);
  const usageSvg = descendants(usage, 'svg')[0];
  const rateSvg = descendants(rates, 'svg')[0];
  const ticks = descendants(usageSvg, 'text').filter((node) => node.attributes.class === 'admin-chart__tick').map((node) => node.textContent);

  assert.ok(ticks.length > 2);
  assert.ok(ticks.every((tick) => /^\d[\d,]*$/.test(tick)), `count ticks are integers: ${ticks.join(', ')}`);
  const grid = descendants(usageSvg, 'line').filter((node) => node.attributes.class === 'admin-chart__grid');
  const plotWidth = Number(grid.at(-1).attributes.x1) - Number(grid[0].attributes.x1);
  const requestBar = descendants(usageSvg, 'rect')[0];
  const axisMaximum = Number(ticks.at(-1).replaceAll(',', ''));
  assert.ok(Math.abs(Number(requestBar.attributes.width) / plotWidth - 4889 / axisMaximum) < 0.0001);
  assert.equal(descendants(usageSvg, 'text').some((node) => node.attributes.class === 'admin-chart__value'), false);
  const usageLabels = descendants(usageSvg, 'text').filter((node) => node.attributes.class === 'admin-chart__label').map((node) => node.textContent);
  assert.ok(usageLabels.some((label) => label.endsWith('…')));
  assert.ok(!usageLabels.includes('/api/v1/a-very-long-route-name'));
  const interactiveMarks = descendants(rateSvg, 'rect').filter((mark) => mark.attributes.tabindex === '0');
  assert.ok(interactiveMarks.length > 0);
  assert.ok(interactiveMarks.every((mark) => mark.attributes['aria-label'].includes('/api/v1/')));
  const tooltip = descendants(rates, 'div').find((node) => node.attributes.role === 'tooltip');
  const mark = interactiveMarks[0];
  assert.ok(tooltip?.hidden);
  const truncated = descendants(rateSvg, 'text').find(node => node.textContent.endsWith('…'));
  truncated.dispatch('focus');
  assert.equal(tooltip.textContent, '/api/v1/a-very-long-route-name');
  truncated.dispatch('blur');
  assert.ok(descendants(rateSvg, 'text').some(node => node.textContent === '미관측'));
  mark.dispatch('pointerenter', { pointerType: 'mouse', clientX: 380, clientY: 830 });
  assert.equal(tooltip.hidden, false);
  assert.match(tooltip.textContent, /적중 10건.*관측 10건.*100%/);
  assert.ok(Number.parseFloat(tooltip.style.left) < 390);
  mark.dispatch('pointerleave');
  assert.equal(tooltip.hidden, true);
  mark.dispatch('focus');
  assert.equal(tooltip.hidden, false);
  mark.dispatch('keydown', { key: 'Escape' });
  assert.equal(tooltip.hidden, true);
  mark.dispatch('pointerenter', { pointerType: 'touch', clientX: 20, clientY: 20 });
  assert.equal(tooltip.hidden, true);
  mark.dispatch('click');
  assert.equal(tooltip.hidden, false);
});
