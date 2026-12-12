import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import worker from '../src/index.mjs';

const req = (path, init = {}) => new Request('https://opencigan.pages.dev' + path, init);
test('cloud settings accepts bounded encrypted documents with authorization only on its route', async () => {
  const {env, calls} = setup();
  const payload = 'a'.repeat(90000);
  const response = await worker.fetch(req('/api/v1/cloud-settings', {method: 'PUT', headers: {authorization: 'Bearer sample'}, body: payload}), env);
  assert.equal(response.status, 200);
  assert.equal(calls[0].headers.get('authorization'), 'Bearer sample');
  assert.equal((await calls[0].text()).length, payload.length);
  assert.equal((await worker.fetch(req('/api/v1/cloud-settings', {method: 'PUT', body: 'a'.repeat(132001)}), env)).status, 413);
  assert.equal((await worker.fetch(req('/api/v1/cloud-settings', {method: 'POST'}), env)).status, 405);
});
function setup({search = true, general = true, failFetch = false, blockedKey = ''} = {}) {
  const calls = [];
  const limits = [];
  const env = {
    ALLOWED_ORIGINS: 'https://opencigan.mcv.kr,https://transient-onlooker.github.io',
    PRIVATE_API: { fetch: async (request) => {
      calls.push(request);
      if (failFetch) throw new Error('private origin unreachable: do not disclose');
      return new Response('calendar data', { status: 200, headers: { ETag: '"abc"' } });
    } },
    SEARCH_RATE: { limit: async ({key}) => { limits.push(['search', key]); return { success: search }; } },
    GENERAL_RATE: { limit: async ({key}) => { limits.push(['general', key]); return { success: general }; } },
    TIMETABLE_RATE: { limit: async ({key}) => { limits.push(['timetable', key]); return { success: blockedKey !== `timetable:${key}` }; } },
    CALENDAR_RATE: { limit: async ({key}) => { limits.push(['calendar', key]); return { success: blockedKey !== `calendar:${key}` }; } },
    MEAL_RATE: { limit: async ({key}) => { limits.push(['meal', key]); return { success: blockedKey !== `meal:${key}` }; } },
    ADMIN_RATE: { limit: async ({key}) => { limits.push(['admin', key]); return { success: blockedKey !== `admin:${key}` }; } },
    WEBHOOK_RATE: { limit: async ({key}) => { limits.push(['webhook', key]); return { success: blockedKey !== `webhook:${key}` }; } },
    SUGGESTION_RATE: { limit: async ({key}) => { limits.push(['suggestion', key]); return { success: blockedKey !== `suggestion:${key}` }; } },
  };
  return { env, calls, limits };
}

test('timetable deadline aborts the private request and returns a gateway error', async (t) => {
  const deadline = new AbortController();
  let budget;
  t.mock.method(AbortSignal, 'timeout', (ms) => { budget = ms; return deadline.signal; });
  const { env } = setup();
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  env.PRIVATE_API.fetch = request => new Promise((_resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
    entered();
  });
  const pending = worker.fetch(req('/api/v1/timetable?school=1%3Atest&week=2026-11-23'), env);
  await started;
  assert.equal(budget, 40_000);
  deadline.abort();
  const response = await pending;
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unavailable');
});

test('calendar deadline aborts the private request and returns a gateway error', async (t) => {
  const deadline = new AbortController();
  let budget;
  t.mock.method(AbortSignal, 'timeout', (ms) => { budget = ms; return deadline.signal; });
  const { env } = setup();
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  env.PRIVATE_API.fetch = request => new Promise((_resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
    entered();
  });
  const pending = worker.fetch(req('/api/v1/timetable.ics?school=1%3Atest&grade=1&class=1&weeks=2'), env);
  await started;
  assert.equal(budget, 40_000);
  deadline.abort();
  const response = await pending;
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unavailable');
});

test('gateway errors follow the API error contract and retain message compatibility', async () => {
  const responses = [
    await worker.fetch(req('/unknown'), setup().env),
    await worker.fetch(req('/api/v1/status', {method: 'POST'}), setup().env),
    await worker.fetch(req('/api/v1/schools'), setup({search: false}).env),
    await worker.fetch(req('/api/v1/status'), {}),
    await worker.fetch(req('/api/v1/status'), setup({failFetch: true}).env),
  ];
  for (const response of responses) {
    const body = await response.json();
    assert.equal(typeof body.error, 'string');
    assert.equal(typeof body.code, 'string');
    assert.equal(body.message, body.error);
  }
  assert.deepEqual(responses.map(response => response.status), [404, 405, 429, 503, 503]);
});

test('only /api/v1/ routes are forwarded; no open proxy', async () => {
  const { env, calls } = setup();
  assert.equal((await worker.fetch(req('/private?url=http://evil.test'), env)).status, 404);
  assert.equal((await worker.fetch(req('/internal/v1/timetable?school=2%3AExample&week=2026-11-23', {headers: {Authorization: 'Bearer secret'}}), env)).status, 404);
  assert.equal((await worker.fetch(req('/api/other'), env)).status, 404);
  assert.equal((await worker.fetch(req('/api/v1/unknown'), env)).status, 404);
  assert.equal((await worker.fetch(req('/api/v1/%2e%2e/admin'), env)).status, 404);
  assert.equal((await worker.fetch(req('/api/v1/status', {method: 'POST'}), env)).status, 405);
  assert.equal(calls.length, 0);
});

test('private history statistics remain unavailable through the public gateway', async () => {
  const { env, calls } = setup();
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    const response = await worker.fetch(req('/api/v1/admin/history-stats?school=123%3Atest&week=2026-11-23', {
      method, headers: { Authorization: 'Bearer test-secret' },
    }), env);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(calls.length, 0);
});

test('requires VPC service and existing core limiters', async () => {
  const response = await worker.fetch(req('/api/v1/status'), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unconfigured');
});

test('status may report gateway rate limiting or private connection failure', async () => {
  const limited = setup({ general: false });
  const blocked = await worker.fetch(req('/api/v1/status'), limited.env);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.equal((await blocked.json()).code, 'edge_rate_limited');
  assert.equal(limited.calls.length, 0);

  const unavailable = setup({ failFetch: true });
  const failed = await worker.fetch(req('/api/v1/status'), unavailable.env);
  assert.equal(failed.status, 503);
  const body = await failed.json();
  assert.equal(body.code, 'gateway_unavailable');
  assert.equal(typeof body.error, 'string');
  assert.equal(unavailable.calls.length, 1);
});

test('anomaly review is opt-in and uses admin rate limiting and bearer forwarding', async () => {
  const path = '/api/v1/admin/access-anomalies?max_status_errors=3';
  const ip = '203.0.113.9';
  const headers = { 'CF-Connecting-IP': ip, Authorization: 'Bearer test-secret' };
  const disabled = setup();
  const hidden = await worker.fetch(req(path, { headers }), disabled.env);
  assert.equal(hidden.status, 404);
  assert.deepEqual(await hidden.json(), {
    code: 'not_found',
    error: 'API 연결을 처리하지 못했어요.',
    message: 'API 연결을 처리하지 못했어요.',
  });
  assert.equal(disabled.calls.length, 0);
  const blocked = setup({ blockedKey: `admin:${ip}` });
  blocked.env.ACCESS_ANOMALIES_ENABLED = '1';
  const limited = await worker.fetch(req(path, { headers }), blocked.env);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.deepEqual(await limited.json(), {
    code: 'edge_rate_limited',
    error: 'API 연결을 처리하지 못했어요.',
    message: 'API 연결을 처리하지 못했어요.',
  });
  assert.equal(blocked.calls.length, 0);
  const enabled = setup();
  enabled.env.ACCESS_ANOMALIES_ENABLED = '1';
  const rejectedMethod = await worker.fetch(req(path, { method: 'POST', headers }), enabled.env);
  assert.equal(rejectedMethod.status, 405);
  assert.deepEqual(await rejectedMethod.json(), {
    code: 'method_not_allowed',
    error: 'API 연결을 처리하지 못했어요.',
    message: 'API 연결을 처리하지 못했어요.',
  });
  assert.equal((await worker.fetch(req(path, { headers }), enabled.env)).status, 200);
  assert.deepEqual(enabled.limits, [['general', ip], ['admin', ip]]);
  assert.equal(enabled.calls[0].headers.get('authorization'), 'Bearer test-secret');
  assert.equal(new URL(enabled.calls[0].url).searchParams.get('max_status_errors'), '3');
  const noLimiter = setup();
  noLimiter.env.ACCESS_ANOMALIES_ENABLED = '1';
  delete noLimiter.env.ADMIN_RATE;
  const unconfigured = await worker.fetch(req(path, { headers }), noLimiter.env);
  assert.equal(unconfigured.status, 503);
  assert.deepEqual(await unconfigured.json(), {
    code: 'gateway_unconfigured',
    error: 'API 연결을 처리하지 못했어요.',
    message: 'API 연결을 처리하지 못했어요.',
  });
  assert.equal(noLimiter.calls.length, 0);
  const preflight = setup();
  preflight.env.ACCESS_ANOMALIES_ENABLED = '1';
  assert.equal((await worker.fetch(req(path, { method: 'OPTIONS', headers }), preflight.env)).status, 200);
  assert.deepEqual(preflight.limits, [['general', `preflight:${ip}`]]);
});

test('school usage aggregation is forwarded through the admin limiter', async () => {
  const { env, calls, limits } = setup();
  const ip = '203.0.113.9';
  const response = await worker.fetch(req('/api/v1/admin/school-usage?days=7&limit=25', {
    headers: {'CF-Connecting-IP': ip, Authorization: 'Bearer admin-secret'},
  }), env);
  assert.equal(response.status, 200);
  assert.deepEqual(limits, [['general', ip], ['admin', ip]]);
  assert.equal(calls[0].headers.get('authorization'), 'Bearer admin-secret');
  assert.equal(new URL(calls[0].url).search, '?days=7&limit=25');
});

test('meal, admin and webhook limits reject only their own category before forwarding', async () => {
  const ip = '203.0.113.9';
  const headers = {'CF-Connecting-IP': ip};
  for (const [category, path, init] of [
    ['meal', '/api/v1/meals', {}],
    ['admin', '/api/v1/admin/analytics', {}],
    ['admin', '/api/v1/admin/school-usage', {}],
    ['webhook', '/api/v1/webhooks', {method: 'POST'}],
    ['webhook', '/api/v1/webhooks/abcdefghijklmnopqrstuvwx/deliveries', {}],
  ]) {
    const { env, calls, limits } = setup({blockedKey: `${category}:${ip}`});
    const response = await worker.fetch(req(path, {...init, headers}), env);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '60');
    assert.equal(calls.length, 0);
    assert.deepEqual(limits, [['general', ip], [category, ip]]);
    assert.equal((await worker.fetch(req('/api/v1/timetable', {headers}), env)).status, 200);
  }
});

test('missing category binding fails closed for that category without disrupting others', async () => {
  const { env, calls } = setup();
  delete env.MEAL_RATE;
  const response = await worker.fetch(req('/api/v1/meals'), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unconfigured');
  assert.equal(calls.length, 0);
  assert.equal((await worker.fetch(req('/api/v1/status'), env)).status, 200);
});

test('private request URL remains fixed and conditional ICS headers survive', async () => {
  const { env, calls } = setup();
  const response = await worker.fetch(req('/api/v1/timetable.ics?school=99', {
    headers: {
      'If-None-Match': '"abc"', 'Accept': 'text/calendar', 'User-Agent': 'OpenCigan-Test/1.0',
      'X-Forwarded-For': '9.9.9.9', Forwarded: 'for=9.9.9.9',
      'CF-Connecting-IP': '203.0.113.9', Host: 'evil.example',
    },
  }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('etag'), '"abc"');
  assert.equal(calls.length, 1);
  const outgoing = calls[0];
  assert.equal(outgoing.url, 'http://127.0.0.1:8000/api/v1/timetable.ics?school=99');
  assert.equal(outgoing.headers.get('if-none-match'), '"abc"');
  assert.equal(outgoing.headers.get('user-agent'), 'OpenCigan-Test/1.0');
  assert.equal(outgoing.headers.get('x-forwarded-for'), null);
  assert.equal(outgoing.headers.get('forwarded'), null);
  assert.equal(outgoing.headers.get('cf-connecting-ip'), null);
  assert.equal(outgoing.headers.get('host'), null);
});

test('history HEAD requests retain method, query and conditional headers', async () => {
  for (const path of ['/api/v1/timetable/history', '/api/v1/timetable/history.rss']) {
    const { env, calls } = setup();
    env.PRIVATE_API.fetch = async (request) => {
      calls.push(request);
      return new Response(null, { status: 304, headers: { ETag: '"abc"' } });
    };
    const response = await worker.fetch(req(`${path}?school=1%3ATest`, {
      method: 'HEAD', headers: { 'If-None-Match': '"abc"' },
    }), env);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'HEAD');
    assert.equal(new URL(calls[0].url).search, '?school=1%3ATest');
    assert.equal(calls[0].headers.get('if-none-match'), '"abc"');
    assert.equal(response.status, 304);
    assert.equal(response.headers.get('etag'), '"abc"');
    assert.equal(await response.text(), '');
  }
});

test('school search is separately rate limited', async () => {
  const { env, calls } = setup({ search: false });
  const response = await worker.fetch(req('/api/v1/schools?q=test'), env);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, 'edge_rate_limited');
  assert.equal(response.headers.get('retry-after'), '60');
  assert.equal(calls.length, 0);
});

test('gateway errors expose retry information only to allowed origins', async () => {
  const { env } = setup({search: false});
  for (const [origin, expected] of [
    ['https://opencigan.mcv.kr', 'https://opencigan.mcv.kr'],
    ['https://opencigan.mcv.kr.evil.example', null],
    ['null', null],
  ]) {
    const response = await worker.fetch(req('/api/v1/schools', {headers: {Origin: origin}}), env);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('access-control-allow-origin'), expected);
    assert.equal(response.headers.get('access-control-expose-headers'), expected ? 'Retry-After' : null);
    assert.equal(response.headers.get('vary'), 'Origin');
  }
  const unconfigured = await worker.fetch(req('/api/v1/status', {headers: {Origin: 'https://opencigan.mcv.kr'}}), {
    ALLOWED_ORIGINS: 'https://opencigan.mcv.kr',
  });
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.headers.get('access-control-allow-origin'), 'https://opencigan.mcv.kr');
});

test('timetable and calendar use separate category budgets alongside the general cap', async () => {
  const ip = '203.0.113.9';
  const { env, calls, limits } = setup({blockedKey: `calendar:${ip}`});
  const headers = {'CF-Connecting-IP': ip, 'X-Forwarded-For': '198.51.100.1'};
  const calendar = await worker.fetch(req('/api/v1/timetable.ics', {headers}), env);
  assert.equal(calendar.status, 429);
  assert.equal(calendar.headers.get('retry-after'), '60');
  assert.equal(calls.length, 0);
  const timetable = await worker.fetch(req('/api/v1/timetable', {headers}), env);
  assert.equal(timetable.status, 200);
  assert.deepEqual(limits, [
    ['general', ip], ['calendar', ip],
    ['general', ip], ['timetable', ip],
  ]);
});

test('per-client timetable exhaustion preserves another client, calendar and preflight', async () => {
  const { env, calls } = setup();
  const counts = new Map();
  env.TIMETABLE_RATE.limit = async ({ key }) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return { success: count <= 1 };
  };
  const origin = 'https://opencigan.mcv.kr';
  const headers = (ip) => ({ Origin: origin, 'CF-Connecting-IP': ip, 'X-Forwarded-For': '192.0.2.3', Forwarded: 'for=192.0.2.3' });
  const a = headers('203.0.113.9');
  const b = headers('198.51.100.10');
  assert.equal((await worker.fetch(req('/api/v1/timetable', { headers: a }), env)).status, 200);
  const limited = await worker.fetch(req('/api/v1/timetable', { headers: a }), env);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, 'edge_rate_limited');
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal(limited.headers.get('access-control-allow-origin'), origin);
  assert.equal(limited.headers.get('access-control-expose-headers'), 'Retry-After');
  assert.equal((await worker.fetch(req('/api/v1/timetable', { headers: b }), env)).status, 200);
  assert.equal((await worker.fetch(req('/api/v1/timetable.ics', { headers: a }), env)).status, 200);
  assert.equal((await worker.fetch(req('/api/v1/timetable', { method: 'OPTIONS', headers: a }), env)).status, 200);
  assert.deepEqual([...counts.entries()], [['203.0.113.9', 2], ['198.51.100.10', 1]]);
  assert.equal(calls.length, 4);
  for (const request of calls) {
    assert.equal(request.headers.get('x-forwarded-for'), null);
    assert.equal(request.headers.get('forwarded'), null);
  }
});

test('OPTIONS uses a separate preflight key and forwards allowed CORS requests', async () => {
  const { env, calls, limits } = setup({ search: false });
  const response = await worker.fetch(req('/api/v1/schools', { method: 'OPTIONS', headers: {Origin: 'https://opencigan.mcv.kr', 'CF-Connecting-IP': '203.0.113.9'} }), env);
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get('origin'), 'https://opencigan.mcv.kr');
  assert.deepEqual(limits, [['general', 'preflight:203.0.113.9']]);
});

test('excessive preflights are rejected before reaching Pi without consuming normal keys', async () => {
  const { env, calls, limits } = setup();
  env.GENERAL_RATE.limit = async ({key}) => { limits.push(['general', key]); return { success: !key.startsWith('preflight:') }; };
  const headers = {Origin: 'https://opencigan.mcv.kr', 'CF-Connecting-IP': '203.0.113.9'};
  const blocked = await worker.fetch(req('/api/v1/meals', {method: 'OPTIONS', headers}), env);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.equal(blocked.headers.get('access-control-allow-origin'), 'https://opencigan.mcv.kr');
  assert.equal(calls.length, 0);
  assert.equal((await worker.fetch(req('/api/v1/meals', {headers}), env)).status, 200);
  assert.deepEqual(limits, [['general', 'preflight:203.0.113.9'], ['general', '203.0.113.9'], ['meal', '203.0.113.9']]);
});

test('preflight limiter failure returns 503 and never forwards to Pi', async () => {
  const { env, calls } = setup();
  env.GENERAL_RATE.limit = async () => { throw new Error('limiter unavailable'); };
  const response = await worker.fetch(req('/api/v1/meals', {method: 'OPTIONS'}), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unavailable');
  assert.equal(calls.length, 0);
});

test('gateway failure diagnostics distinguish stages without logging request data', async () => {
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const request = () => req('/api/v1/timetable?school=private-school', {
      headers: { 'CF-Connecting-IP': '203.0.113.9', Authorization: 'Bearer private-token' },
    });
    const limiter = setup().env;
    limiter.GENERAL_RATE.limit = async () => { throw new Error('private-limiter-error'); };
    assert.equal((await worker.fetch(request(), limiter)).status, 503);
    const preflight = setup().env;
    preflight.GENERAL_RATE.limit = limiter.GENERAL_RATE.limit;
    assert.equal((await worker.fetch(req('/api/v1/timetable', { method: 'OPTIONS' }), preflight)).status, 503);
    const signing = setup().env;
    signing.PROXY_IP_SIGNING_KEY = 'short';
    assert.equal((await worker.fetch(request(), signing)).status, 503);
    const upstream = setup({ failFetch: true }).env;
    assert.equal((await worker.fetch(request(), upstream)).status, 503);
    assert.deepEqual(warnings.slice(0, 2), [
      ['gateway_failure stage=request_limit'], ['gateway_failure stage=preflight_limit'],
    ]);
    assert.deepEqual(warnings.slice(2).map(args => args.slice(0, 2)), [
      ['gateway_failure stage=%s elapsed_ms=%d', 'signing'],
      ['gateway_failure stage=%s elapsed_ms=%d', 'private_fetch'],
    ]);
    for (const args of warnings.slice(2)) assert.ok(Number.isInteger(args[2]) && args[2] >= 0);
    assert.doesNotMatch(JSON.stringify(warnings), /private-school|private-token|203\.0\.113\.9|private-limiter-error/);
  } finally {
    console.warn = original;
  }
});

test('injected private fetch continues after the incoming request is aborted', async () => {
  const { env } = setup();
  const incoming = new AbortController();
  let started, release;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const pendingResponse = new Promise(resolve => { release = resolve; });
  env.PRIVATE_API.fetch = async (outbound) => {
    started(outbound);
    return pendingResponse;
  };
  const pending = worker.fetch(req('/api/v1/status', { signal: incoming.signal }), env);
  const outbound = await startedPromise;
  incoming.abort();
  assert.equal(incoming.signal.aborted, true);
  assert.equal(outbound.signal.aborted, false);
  release(new Response('ok'));
  assert.equal((await pending).status, 200);
});

test('webhook PUT preserves authorization and JSON body', async () => {
  const { env, calls } = setup();
  const response = await worker.fetch(req('/api/v1/webhooks/abcdefghijklmnopqrstuvwx', {
    method: 'PUT',
    headers: { 'Authorization': 'Bearer example', 'Content-Type': 'application/json' },
    body: '{"filters":{}}',
  }), env);
  assert.equal(response.status, 200);
  assert.equal(calls[0].method, 'PUT');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer example');
  assert.equal(await calls[0].text(), '{"filters":{}}');
});

test('webhook token rotation forwards the authenticated JSON body and rejects GET', async () => {
  const { env, calls } = setup();
  const allowed = await worker.fetch(req('/api/v1/webhooks/abcdefghijklmnopqrstuvwx/rotate', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ newToken: 'b'.repeat(43) }),
  }), env);
  assert.equal(allowed.status, 200);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer example');
  assert.deepEqual(await calls[0].json(), { newToken: 'b'.repeat(43) });
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/api/v1/webhooks/abcdefghijklmnopqrstuvwx/rotate');

  const getBlocked = await worker.fetch(req('/api/v1/webhooks/abcdefghijklmnopqrstuvwx/rotate', {
    method: 'GET',
    headers: { 'Authorization': 'Bearer example' },
  }), env);
  assert.equal(getBlocked.status, 405);
});

test('webhook templates forward only the supported methods', async () => {
  const { env, calls } = setup();
  const path = '/api/v1/webhooks/abcdefghijklmnopqrstuvwx/template';
  const headers = { Authorization: 'Bearer example', 'Content-Type': 'application/json' };
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await worker.fetch(req(path, { method, headers, ...(method === 'PUT' ? { body: '{}' } : {}) }), env);
    assert.equal(response.status, 200);
  }
  assert.equal((await worker.fetch(req(path, { method: 'POST', headers }), env)).status, 405);
  assert.equal((await worker.fetch(req(`${path}/preview`, { method: 'POST', headers, body: '{}' }), env)).status, 200);
  assert.equal((await worker.fetch(req(`${path}/preview`, { method: 'GET', headers }), env)).status, 405);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].headers.get('authorization'), 'Bearer example');
});

test('webhook schedule forwards only management methods with authorization', async () => {
  const { env, calls } = setup();
  const path = '/api/v1/webhooks/abcdefghijklmnopqrstuvwx/schedule';
  const headers = { Authorization: 'Bearer example', 'Content-Type': 'application/json' };
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await worker.fetch(req(path, { method, headers, ...(method === 'PUT' ? { body: '{}' } : {}) }), env);
    assert.equal(response.status, 200);
  }
  assert.equal((await worker.fetch(req(path, { method: 'POST', headers }), env)).status, 405);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.headers.get('authorization') === 'Bearer example'));
});

test('webhook read HEAD requests reach the private API with management authorization', async () => {
  const { env, calls } = setup();
  for (const suffix of ['', '/schedule', '/template', '/deliveries']) {
    const response = await worker.fetch(req('/api/v1/webhooks/abcdefghijklmnopqrstuvwx' + suffix,
      { method: 'HEAD', headers: { Authorization: 'Bearer example' } }), env);
    assert.equal(response.status, 200);
  }
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.method === 'HEAD' && call.headers.get('authorization') === 'Bearer example'));
});

test('limits streamed request bodies to the backend 4096 byte limit', async () => {
  const { env, calls } = setup();
  const path = '/api/v1/analytics/pageview';
  const accepted = await worker.fetch(req(path, {method: 'POST', body: 'a'.repeat(4096)}), env);
  assert.equal(accepted.status, 200);
  assert.equal((await calls[0].arrayBuffer()).byteLength, 4096);
  const oversized = await worker.fetch(req(path, {method: 'POST', body: 'a'.repeat(4097)}), env);
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, 'payload_too_large');
  assert.equal(calls.length, 1);
  const stream = new ReadableStream({start(controller) {
    controller.enqueue(new Uint8Array(4096));
    controller.enqueue(new Uint8Array(1));
    controller.close();
  }});
  const streamed = await worker.fetch(req(path, {method: 'POST', body: stream, duplex: 'half'}), env);
  assert.equal(streamed.status, 413);
  assert.equal(calls.length, 1);
});

test('private service errors do not expose internal exception messages', async () => {
  const { env } = setup({failFetch: true});
  const response = await worker.fetch(req('/api/v1/status'), env);
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.equal(body.includes('private origin unreachable'), false);
});

test('HEAD failures contain no response body', async () => {
  const response = await worker.fetch(req('/api/v1/status',{method:'HEAD'}), {});
  assert.equal(response.status, 503);
  assert.equal(await response.text(), '');
});


test('signed visitor IP uses Cloudflare IP and binds method path and query', async () => {
  const { env, calls } = setup();
  env.PROXY_IP_SIGNING_KEY = 'long-shared-key-for-testing-only-0123456789abcdef';
  const result = await worker.fetch(req('/api/v1/timetable?school=2%3AExample&grade=2', {
    headers: {
      'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '192.0.2.44',
      'X-Opencigan-Client-IP': '192.0.2.44', 'X-Opencigan-IP-Signature': 'spoofed',
    },
  }), env);
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  const h = calls[0].headers;
  const ts = h.get('x-opencigan-ip-timestamp');
  assert.equal(h.get('x-opencigan-client-ip'), '203.0.113.9');
  assert.ok(Math.abs(Date.now()/1000 - Number(ts)) < 60);
  assert.equal(h.get('x-forwarded-for'), null);
  const message = ['GET','/api/v1/timetable','school=2%3AExample&grade=2','203.0.113.9',ts].join('\n');
  assert.equal(h.get('x-opencigan-ip-signature'), createHmac('sha256', env.PROXY_IP_SIGNING_KEY).update(message).digest('hex'));
});

test('malformed edge IP does not produce signed attribution', async () => {
  const { env, calls } = setup();
  env.PROXY_IP_SIGNING_KEY = 'long-shared-key-for-testing-only-0123456789abcdef';
  for (const ip of ['999.1.1.1', 'not-an-ip', '1.2.3.4:5555']) {
    assert.equal((await worker.fetch(req('/api/v1/status', {headers:{
      'CF-Connecting-IP': ip, 'X-Opencigan-Client-IP': '198.51.100.1',
    }}),env)).status, 200);
  }
  assert.equal(calls.length, 3);
  for (const request of calls) {
    assert.equal(request.headers.get('x-opencigan-client-ip'), null);
    assert.equal(request.headers.get('x-opencigan-ip-signature'), null);
  }
});

test('invalid configured signing key fails closed', async () => {
  const { env, calls } = setup();
  env.PROXY_IP_SIGNING_KEY = 'short';
  const response = await worker.fetch(req('/api/v1/status',{headers:{'CF-Connecting-IP':'203.0.113.9'}}),env);
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
  assert.equal((await response.json()).code, 'gateway_unavailable');
});

test('suggestion gateway forwards only supported collection, author and admin methods', async () => {
  const { env, calls } = setup();
  const id = 'a'.repeat(24);
  for (const [path, method] of [
    ['/api/v1/suggestions', 'GET'], ['/api/v1/suggestions', 'POST'],
    [`/api/v1/suggestions/${id}`, 'GET'],
    ['/api/v1/admin/suggestions', 'GET'],
    [`/api/v1/admin/suggestions/${id}`, 'PATCH'],
    [`/api/v1/admin/suggestions/${id}`, 'DELETE'],
  ]) assert.equal((await worker.fetch(req(path, { method }), env)).status, 200, `${method} ${path}`);
  for (const [path, method, code] of [
    ['/api/v1/suggestions', 'DELETE', 405],
    [`/api/v1/suggestions/${id}`, 'POST', 405],
    ['/api/v1/admin/suggestions', 'POST', 405],
    [`/api/v1/admin/suggestions/${id}`, 'GET', 405],
    ['/api/v1/admin/suggestions/invalid', 'PATCH', 404],
    ['/api/v1/suggestions/invalid', 'GET', 404],
  ]) assert.equal((await worker.fetch(req(path, { method }), env)).status, code, `${method} ${path}`);
  assert.equal(calls.length, 6);
});

test('suggestion writes use a separate edge budget and require a configured binding', async () => {
  const ip = '203.0.113.9';
  const headers = { 'CF-Connecting-IP': ip };
  const blocked = setup({ blockedKey: `suggestion:write:${ip}` });
  const limited = await worker.fetch(req('/api/v1/suggestions', { method: 'POST', headers }), blocked.env);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.equal(blocked.calls.length, 0);
  assert.deepEqual(blocked.limits, [['general', ip], ['suggestion', `write:${ip}`]]);
  assert.equal((await worker.fetch(req('/api/v1/suggestions', { headers }), blocked.env)).status, 200);
  const missing = setup();
  delete missing.env.SUGGESTION_RATE;
  const response = await worker.fetch(req('/api/v1/suggestions', { headers }), missing.env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unconfigured');
  assert.equal(missing.calls.length, 0);
  assert.equal((await worker.fetch(req('/api/v1/status', { headers }), missing.env)).status, 200);
});

test('suggestion POST accepts a bounded 32768-byte body and rejects larger streams', async () => {
  const { env, calls, limits } = setup();
  const path = '/api/v1/suggestions';
  const acceptedBody = 's'.repeat(32768);
  const accepted = await worker.fetch(req(path, { method: 'POST', body: acceptedBody }), env);
  assert.equal(accepted.status, 200);
  assert.equal((await calls[0].arrayBuffer()).byteLength, 32768);
  assert.deepEqual(limits.slice(0, 2), [['general', 'unidentified'], ['suggestion', 'write:unidentified']]);

  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(32768));
    controller.enqueue(new Uint8Array(1));
    controller.close();
  }});
  const oversized = await worker.fetch(req(path, { method: 'POST', body: stream, duplex: 'half' }), env);
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, 'payload_too_large');
  assert.equal(calls.length, 1);
});
