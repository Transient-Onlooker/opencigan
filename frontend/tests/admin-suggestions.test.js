import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

class Element {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  dispatch(name) {
    const event = { preventDefault() {} };
    return this.listeners[name]?.(event);
  }
}

function createDocument() {
  return { createElement(tagName) { return new Element(tagName, this); } };
}

function descendants(element, predicate, result = []) {
  if (predicate(element)) result.push(element);
  for (const child of element.children) descendants(child, predicate, result);
  return result;
}

function buttonWithText(root, text) {
  return descendants(root, (element) => element.tagName === 'button' && element.textContent === text)[0];
}

async function loadModule(fetchImpl, confirm = () => true) {
  const [source, locale] = await Promise.all(['admin-suggestions', 'locale']
    .map((file) => readFile(new URL(`../src/${file}.ts`, import.meta.url), 'utf8')));
  const compile = (text) => ts.transpile(text, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  const localeExports = {};
  runInNewContext(compile(locale), { exports: localeExports });
  const exports = {};
  runInNewContext(compile(source), {
    exports, fetch: fetchImpl, URLSearchParams, AbortController, AbortSignal, encodeURIComponent, JSON, Error, Set,
    localStorage: { getItem: () => null },
    require(path) {
      if (path === './locale') return localeExports;
      throw new Error(`Unexpected import: ${path}`);
    },
    window: { confirm },
  });
  return exports.mountSuggestions;
}

function suggestion(overrides = {}) {
  return {
    id: 'a'.repeat(24), title: '<img src=x onerror=alert(1)>', description: '<script>unsafe()</script>',
    context: '<b>context</b>', status: 'pending', created_at: '2026-11-27T10:00:00+09:00',
    reviewed_at: null, merged_into: null, reviewer_note: null, ...overrides,
  };
}

function response(status, data) {
  return { ok: status >= 200 && status < 300, status, async json() { return data; } };
}

test('merges into an ID outside the visible page', async () => {
  const calls = [];
  const mount = await loadModule(async (url, options) => {
    calls.push({ url, options });
    return response(200, { suggestions: [suggestion()], nextCursor: null });
  });
  const container = new Element('div', createDocument());
  mount(container, 'token', '');
  await settle();
  const input = descendants(container, element => element.placeholder === '다른 페이지의 병합 대상 ID')[0];
  input.value = 'z'.repeat(24);
  buttonWithText(container, '병합').dispatch('click');
  await settle();
  const patch = calls.find(call => call.options.method === 'PATCH');
  assert.equal(JSON.parse(patch.options.body).merged_into, 'z'.repeat(24));
});

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

test('loads admin suggestions safely and sends confirmed status changes with the bearer token', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'PATCH') return response(200, {});
    return response(200, { suggestions: calls.some((call) => call.options.method === 'PATCH') ? [] : [suggestion()], nextCursor: null });
  };
  const mount = await loadModule(fetchImpl);
  const doc = createDocument();
  const container = new Element('div', doc);
  mount(container, 'admin-secret', 'https://api.example/');
  await settle();

  assert.match(calls[0].url, /^https:\/\/api\.example\/api\/v1\/admin\/suggestions\?/);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer admin-secret');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  const paragraphs = descendants(container, (element) => element.tagName === 'p').map((element) => element.textContent);
  assert.ok(paragraphs.includes('<script>unsafe()</script>'));
  assert.equal(descendants(container, (element) => element.tagName === 'script').length, 0);
  assert.equal(descendants(container, (element) => element.tagName === 'img').length, 0);

  buttonWithText(container, '승인').dispatch('click');
  await settle();
  const patch = calls.find((call) => call.options.method === 'PATCH');
  assert.ok(patch);
  assert.equal(patch.options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(patch.options.body), { status: 'approved' });
  assert.equal(calls.filter((call) => !call.options.method).length, 2);
});

test('paginates with the returned cursor and omits mutations when confirmation is declined', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return response(200, { suggestions: [suggestion()], nextCursor: calls.length === 1 ? '51' : null });
  };
  const mount = await loadModule(fetchImpl, () => false);
  const doc = createDocument();
  const container = new Element('div', doc);
  mount(container, 'token', '');
  await settle();

  buttonWithText(container, '다음 페이지').dispatch('click');
  await settle();
  assert.match(calls[1].url, /cursor=51/);
  buttonWithText(container, '이전 페이지').dispatch('click');
  await settle();
  assert.doesNotMatch(calls[2].url, /cursor=/);
  buttonWithText(container, '삭제').dispatch('click');
  await settle();
  assert.equal(calls.length, 3);
});

test('edits and clears the reporter-visible response without sending the internal note', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return options.method === 'PATCH' ? response(200, {}) : response(200, {
      suggestions: [suggestion({ reviewer_note: 'private', public_response: '이전 답변', issue_url: 'https://github.com/Transient-Onlooker/opencigan/issues/1' })], nextCursor: null,
    });
  };
  const mount = await loadModule(fetchImpl);
  const doc = createDocument();
  const container = new Element('div', doc);
  mount(container, 'admin-secret', '');
  await settle();
  const reply = descendants(container, (el) => el.tagName === 'textarea')[0];
  const issue = descendants(container, (el) => el.tagName === 'input' && el.type === 'url')[0];
  assert.equal(reply.value, '이전 답변');
  reply.value = '새 답변';
  issue.value = '';
  buttonWithText(container, '공개 답변 저장').dispatch('click');
  await settle();
  const patch = calls.find((call) => call.options.method === 'PATCH');
  assert.equal(patch.options.headers.Authorization, 'Bearer admin-secret');
  assert.deepEqual(JSON.parse(patch.options.body), { public_response: '새 답변', issue_url: null });
});

test('public listing is disabled for old servers and requires an explicit choice on new servers', async () => {
  for (const available of [false, true]) {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      return options.method === 'PATCH' ? response(200, {}) : response(200, {
        suggestions: [suggestion(available ? { public_listing_enabled: 0 } : {})], nextCursor: null,
      });
    };
    const mount = await loadModule(fetchImpl);
    const doc = createDocument();
    const container = new Element('div', doc);
    mount(container, 'admin-secret', '');
    await settle();
    const toggle = descendants(container, el => el.tagName === 'input' && el.type === 'checkbox')[0];
    assert.equal(toggle.disabled, !available);
    assert.equal(toggle.checked, false);
    if (available) toggle.checked = true;
    buttonWithText(container, '공개 답변 저장').dispatch('click');
    await settle();
    const payload = JSON.parse(calls.find(call => call.options.method === 'PATCH').options.body);
    if (available) assert.equal(payload.public_listing_enabled, true);
    else assert.equal('public_listing_enabled' in payload, false);
  }
});

test('saving a reply preserves the current page and unsaved edits and only clears an explicitly emptied note', async () => {
  const calls = [];
  const first = suggestion({ title: '첫 제안' });
  const target = suggestion({ id: 'b'.repeat(24), title: '저장할 제안', reviewer_note: '관리자 메모' });
  const other = suggestion({ id: 'c'.repeat(24), title: '나중에 저장할 제안', public_listing_enabled: 0 });
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'PATCH') {
      Object.assign(target, JSON.parse(options.body));
      return response(200, target);
    }
    return response(200, url.includes('cursor=51')
      ? { suggestions: [target, other], nextCursor: null, preservesReviewerNote: true }
      : { suggestions: [first], nextCursor: '51' });
  };
  const mount = await loadModule(fetchImpl);
  const container = new Element('div', createDocument());
  mount(container, 'synthetic-token', '');
  await settle();
  buttonWithText(container, '다음 페이지').dispatch('click');
  await settle();
  const field = (label) => descendants(container, (el) => el.attributes['aria-label'] === label)[0];
  for (const [label, value] of [['저장할 제안 공개 답변', '저장할 답변'], ['나중에 저장할 제안 공개 답변', '작성 중']]) {
    field(label).value = value;
    field(label).dispatch('input');
  }
  const checkbox = () => descendants(container, el => el.tagName === 'input' && el.type === 'checkbox')[1];
  checkbox().checked = true;
  checkbox().dispatch('change');
  buttonWithText(container, '공개 답변 저장').dispatch('click');
  await settle();
  assert.match(calls.at(-1).url, /cursor=51/);
  assert.equal(field('나중에 저장할 제안 공개 답변').value, '작성 중');
  assert.equal(checkbox().checked, true);
  assert.equal(field('저장할 제안 검토 메모').value, '관리자 메모');
  assert.equal(buttonWithText(container, '이전 페이지').hidden, false);
  buttonWithText(container, '승인').dispatch('click');
  await settle();
  assert.deepEqual(JSON.parse(calls.at(-2).options.body), { status: 'approved' });
  field('저장할 제안 검토 메모').value = '';
  field('저장할 제안 검토 메모').dispatch('input');
  buttonWithText(container, '거절').dispatch('click');
  await settle();
  assert.deepEqual(JSON.parse(calls.at(-2).options.body), { status: 'rejected', reviewer_note: null });
});

test('status updates preserve the displayed note when the API is still on the previous release', async () => {
  const calls = [];
  const mount = await loadModule(async (_url, options) => {
    calls.push(options);
    return response(200, { suggestions: [suggestion({ reviewer_note: '기존 메모' })], nextCursor: null });
  });
  const container = new Element('div', createDocument());
  mount(container, 'synthetic-token', '');
  await settle();
  buttonWithText(container, '승인').dispatch('click');
  await settle();
  assert.deepEqual(JSON.parse(calls.find((call) => call.method === 'PATCH').body), { status: 'approved', reviewer_note: '기존 메모' });
});

test('cleanup aborts active requests, clears rendered DOM, and prevents later rendering', async () => {
  let requestSignal;
  let resolveFetch;
  const fetchImpl = (_url, options) => {
    requestSignal = options.signal;
    return new Promise((resolve) => { resolveFetch = resolve; });
  };
  const mount = await loadModule(fetchImpl);
  const doc = createDocument();
  const container = new Element('div', doc);
  const cleanup = mount(container, 'sensitive-admin-token', '');
  await settle();
  cleanup();

  assert.equal(requestSignal.aborted, true);
  assert.deepEqual(container.children, []);
  resolveFetch(response(200, { suggestions: [suggestion()], nextCursor: null }));
  await settle();
  assert.deepEqual(container.children, []);
  cleanup();
});

test('reports authentication and malformed response failures in the status region', async () => {
  for (const [result, expected] of [
    [response(401, {}), '관리자 토큰을 확인해 주세요.'],
    [response(200, { suggestions: 'invalid', nextCursor: null }), '서버 응답 형식이 올바르지 않습니다.'],
  ]) {
    const mount = await loadModule(async () => result);
    const doc = createDocument();
    const container = new Element('div', doc);
    mount(container, 'token', '');
    await settle();
    assert.equal(descendants(container, (element) => element.attributes.role === 'status')[0].textContent, expected);
  }
});
