import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('cache cards distinguish absent, unobserved, and zero outcomes', async () => {
  const source = (await readFile(new URL('../src/admin.ts', import.meta.url), 'utf8')).replaceAll('import.meta.env', '{}');
  const exports = {};
  let payload;
  runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), {
    exports, require: () => ({ createAnalyticsCharts: () => [] }),
    fetch: async () => ({ ok: true, json: async () => payload }),
    AbortController, AbortSignal, URLSearchParams, setInterval, clearInterval,
    location: { hostname: 'localhost' },
  });
  class Element {
    constructor() { this.children = []; this.listeners = {}; this.dataset = {}; this.value = ''; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    replaceChildren(...nodes) { this.children = nodes; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute() {}
    matches() { return false; }
    closest() { return { after() {}, nextElementSibling: null }; }
  }
  const elements = new Map();
  const doc = { createElement: () => new Element() };
  const root = { ownerDocument: doc, querySelector(selector) {
    if (selector.startsWith('#history-')) return null;
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  } };
  root.querySelector('#days').value = '30';
  exports.mountAdmin(root, () => 'token');
  const base = { visitors: 0, sessions: 0, pageViews: 0, apiRequests: 1, apiErrorRate: 0, apiAverageMs: 0, droppedApiEvents: 0, daily: [], routes: [] };
  for (const [cacheData, expectedRate, expectedHit] of [
    [{ cacheStatuses: { miss: 1 }, cacheObserved: 1 }, '0.0%', '0'],
    [{ cacheStatuses: { miss: 1 } }, '0.0%', '0'],
    [{ cacheStatuses: {}, cacheObserved: 0 }, '미관측', '미관측'],
    [{}, '미제공', '미제공'],
  ]) {
    payload = { ...base, ...cacheData };
    await root.querySelector('#login').listeners.submit({ preventDefault() {} });
    const cards = root.querySelector('#metrics').children;
    const value = (label) => cards.find((card) => card.children[0].textContent === label).children[1].textContent;
    assert.equal(value('시간표 캐시 적중률'), expectedRate);
    assert.equal(value('캐시 적중'), expectedHit);
  }
});
