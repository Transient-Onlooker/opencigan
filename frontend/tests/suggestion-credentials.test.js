import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/suggestion-credentials.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { credentialKey, migrateCredentials, readCredentials } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);
const entry = (id, token = 'a') => ({ id: id.padStart(24, '0'), token: token.repeat(43) });

function storage(value) {
  let raw = value === undefined ? null : JSON.stringify(value);
  return {
    getItem: () => raw,
    setItem: (key, text) => { assert.equal(key, credentialKey); raw = text; },
    removeItem: (key) => { assert.equal(key, credentialKey); raw = null; },
  };
}

test('merges legacy session entries without replacing a saved credential or losing overflow', () => {
  const entries = Array.from({ length: 19 }, (_, index) => entry(String(index)));
  const local = storage(entries);
  const legacy = storage([entries[0], entry('0', 'b'), entry('new'), entry('extra')]);
  const result = migrateCredentials(local, legacy);
  assert.deepEqual(result.entries, [...entries, entry('new')]);
  assert.deepEqual(readCredentials(local), result.entries);
  assert.deepEqual(readCredentials(legacy), [entry('0', 'b'), entry('extra')]);
});

test('preserves old tab credentials when a browser blocks saving', () => {
  const local = storage();
  local.setItem = () => { throw new Error('blocked'); };
  const legacy = storage(entry('old'));
  assert.throws(() => migrateCredentials(local, legacy), /blocked/);
  assert.deepEqual(readCredentials(legacy), [entry('old')]);
});
