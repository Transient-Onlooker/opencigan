import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';

const source = (await readFile(new URL('../src/cloud-settings.ts', import.meta.url), 'utf8')).replace('import.meta.env.VITE_API_BASE_URL', "''");
const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
let document = null;
let authorization = '';
const fetch = async (_url, options) => {
  authorization = options.headers.Authorization;
  if (options.method === 'GET') return document ? Response.json(document) : new Response('', {status: 404});
  const body = JSON.parse(options.body);
  if (options.method === 'DELETE') { document = null; return Response.json({code: 'deleted'}); }
  if ((document?.revision ?? 0) !== body.revision) return new Response('', {status: 409});
  document = {revision: body.revision + 1, updatedAt: 100, ciphertext: body.ciphertext};
  return Response.json({code: 'ok'});
};
const exports = {};
runInNewContext(js, {exports, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, AbortSignal, fetch, btoa, atob});

test('recovery code stays local and encrypted settings round-trip', async () => {
  const code = exports.newRecoveryCode();
  const text = JSON.stringify({schoolId: 'example-school', lessonTimes: {}});
  assert.equal(await exports.readCloudSettings(code), null);
  await exports.saveCloudSettings(code, text, 0);
  assert.ok(!authorization.includes(code));
  assert.ok(!Buffer.from(document.ciphertext, 'base64').includes(Buffer.from('example-school')));
  assert.equal((await exports.readCloudSettings(code)).text, text);
  await assert.rejects(exports.saveCloudSettings(code, text, 0), /다른 기기/);
});

test('maximum size documents round-trip without exceeding argument limits', async () => {
  document = null;
  const code = exports.newRecoveryCode();
  const text = 'x'.repeat(64 * 1024);
  await exports.saveCloudSettings(code, text, 0);
  assert.equal((await exports.readCloudSettings(code)).text, text);
});

test('save checks local state after encryption and before sending', async () => {
  let resume, started;
  const encryptionStarted = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { resume = resolve; });
  const subtle = new Proxy(webcrypto.subtle, { get(target, key) {
    if (key === 'encrypt') return async (...args) => { started(); await gate; return target.encrypt(...args); };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  let sent = false, changed = false;
  const isolated = {};
  runInNewContext(js, {exports: isolated, crypto: {subtle, getRandomValues: webcrypto.getRandomValues.bind(webcrypto)},
    TextEncoder, TextDecoder, Uint8Array, AbortSignal, fetch: async () => { sent = true; }, btoa, atob});
  const saving = isolated.saveCloudSettings(isolated.newRecoveryCode(), '{}', 0, () => {
    if (changed) throw new Error('changed');
  });
  await encryptionStarted;
  changed = true;
  resume();
  await assert.rejects(saving, /changed/);
  assert.equal(sent, false);
});

test('delete rechecks the confirmed selection after key derivation', async () => {
  let resume, started;
  const deriving = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { resume = resolve; });
  const subtle = new Proxy(webcrypto.subtle, { get(target, key) {
    if (key === 'deriveBits') return async (...args) => { started(); await gate; return target.deriveBits(...args); };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  let sent = false, changed = false;
  const isolated = {};
  runInNewContext(js, {exports: isolated, crypto: {subtle, getRandomValues: webcrypto.getRandomValues.bind(webcrypto)},
    TextEncoder, TextDecoder, Uint8Array, AbortSignal, fetch: async () => { sent = true; }, btoa, atob});
  const deletion = isolated.deleteCloudSettings(isolated.newRecoveryCode(), 1, () => {
    if (changed) throw new Error('changed');
  });
  await deriving;
  changed = true;
  resume();
  await assert.rejects(deletion, /changed/);
  assert.equal(sent, false);
});
