import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAvailability } from '../e2e-live/availability.mjs';

const web = () => new Response('<div id="app"></div>');
const api = () => Response.json({ status: 'ok' });

test('healthy and recovered runs make two read-only calls without retries', async () => {
  for (const previousFailed of [false, true]) {
    const paths = [];
    const result = await checkAvailability({
      previousFailed,
      request(url, options) {
        assert.equal(options.method, 'GET');
        assert.equal(options.headers, undefined);
        const path = new URL(url).pathname;
        paths.push(path);
        return path === '/' ? web() : api();
      },
      pause() { assert.fail('healthy checks must not retry'); },
    });
    assert.deepEqual(paths, ['/', '/api/v1/status']);
    assert.deepEqual(result, { status: previousFailed ? 'recovered' : 'healthy', stages: [] });
  }
});

test('only failed stages are retried, and only repeated failures alert', async () => {
  for (const repeated of [false, true]) {
    let attempts = 0;
    let pauses = 0;
    const result = await checkAvailability({
      request(url) {
        if (new URL(url).pathname === '/') return web();
        if (++attempts === 1) throw new Error('private exception detail');
        return repeated ? new Response(null, { status: 503 }) : api();
      },
      pause(ms) { assert.equal(ms, 20_000); pauses++; },
    });
    assert.equal(attempts, 2);
    assert.equal(pauses, 1);
    assert.deepEqual(result, { status: repeated ? 'unavailable' : 'transient', stages: ['api'] });
  }
});
