// Launched by tests/test_cloud_settings_integration.py against a loopback-only
// temporary HTTP server and SQLite database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';

const url = process.env.OPENCIGAN_TEST_API;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url || '')) throw new Error('isolated loopback server required');
const source = (await readFile(new URL('../src/cloud-settings.ts', import.meta.url), 'utf8'))
  .replace('import.meta.env.VITE_API_BASE_URL', JSON.stringify(url));
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exports = {};
runInNewContext(js, { exports, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, AbortSignal, fetch, btoa, atob });

const code = exports.newRecoveryCode();
const plaintext = JSON.stringify({format:'opencigan-cloud-settings', version:1, school:{schoolId:'synthetic-school'}, class:null});
assert.equal(await exports.readCloudSettings(code), null);
await exports.saveCloudSettings(code, plaintext, 0);
const otherDevice = await exports.readCloudSettings(code);
assert.equal(otherDevice.text, plaintext);
assert.equal(otherDevice.revision, 1);
await exports.saveCloudSettings(code, plaintext + ' ', otherDevice.revision);
await assert.rejects(exports.saveCloudSettings(code, plaintext, otherDevice.revision), /다른 기기/);
await exports.deleteCloudSettings(code, 2);
await assert.rejects(exports.readCloudSettings(code), /삭제된 복구 코드/);
await assert.rejects(exports.saveCloudSettings(code, plaintext, 0), /다른 기기/);
console.log('encrypted settings integration passed');
