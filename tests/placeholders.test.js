import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractPlaceholders,
  collectPlaceholders,
  toCanonical,
  encodeForClient,
  requiredVariables,
  toInputId,
} from '../src/core/placeholders.js';

test('placeholders: reads ${VAR} and ${VAR:-default}', () => {
  const found = extractPlaceholders('Bearer ${TOKEN} and ${HOST:-localhost}');
  assert.equal(found.length, 2);
  assert.equal(found[0].name, 'TOKEN');
  assert.equal(found[0].kind, 'var');
  assert.equal(found[1].kind, 'default');
  assert.equal(found[1].defaultValue, 'localhost');
});

test('placeholders: reads client-specific spellings', () => {
  const found = extractPlaceholders('${env:CURSOR_TOKEN} ${input:vscode-token}');
  assert.equal(found[0].kind, 'envvar');
  assert.equal(found[0].name, 'CURSOR_TOKEN');
  assert.equal(found[1].kind, 'input');
  assert.equal(found[1].name, 'vscode-token');
});

test('placeholders: ignores non-string values', () => {
  assert.deepEqual(extractPlaceholders(42), []);
  assert.deepEqual(extractPlaceholders(null), []);
});

test('placeholders: toCanonical unifies every client spelling', () => {
  assert.equal(toCanonical('${env:TOKEN}'), '${TOKEN}');
  assert.equal(toCanonical('${input:my-token}'), '${MY_TOKEN}');
  assert.equal(toCanonical('${A}'), '${A}');
  assert.equal(toCanonical('${A:-b}'), '${A:-b}');
});

test('placeholders: collectPlaceholders walks nested values with paths', () => {
  const found = collectPlaceholders({ env: { TOKEN: '${A}' }, args: ['x', '${B}'] }, 'server');
  assert.equal(found.length, 2);
  assert.equal(found[0].path, 'server.env.TOKEN');
  assert.equal(found[1].path, 'server.args[1]');
});

test('placeholders: encodes for Cursor as ${env:VAR}', () => {
  const out = encodeForClient('Bearer ${TOKEN}', 'cursor');
  assert.equal(out.text, 'Bearer ${env:TOKEN}');
});

test('placeholders: warns that Claude Desktop does not expand variables', () => {
  const out = encodeForClient('${TOKEN}', 'claude-desktop');
  assert.equal(out.text, '${TOKEN}');
  assert.equal(out.warnings[0].code, 'PLH010');
});

test('placeholders: builds VS Code inputs with password for secret names', () => {
  const inputs = new Map();
  const out = encodeForClient('Bearer ${GITHUB_TOKEN}', 'vscode', { inputs });
  assert.equal(out.text, 'Bearer ${input:github-token}');
  const input = inputs.get('github-token');
  assert.equal(input.type, 'promptString');
  assert.equal(input.password, true);
});

test('placeholders: VS Code input keeps a default when one is given', () => {
  const inputs = new Map();
  encodeForClient('${REGION:-us-east-1}', 'vscode', { inputs });
  assert.equal(inputs.get('region').default, 'us-east-1');
  assert.equal(inputs.get('region').password, undefined);
});

test('placeholders: Cursor drops a default and says so', () => {
  const out = encodeForClient('${REGION:-us-east-1}', 'cursor');
  assert.equal(out.text, '${env:REGION}');
  assert.equal(out.warnings[0].code, 'PLH012');
});

test('placeholders: requiredVariables skips names that have a default', () => {
  const vars = requiredVariables({ command: 'npx', args: ['${A}', '${B:-x}'], env: { C: '${C}' } });
  assert.deepEqual(vars, ['A', 'C']);
});

test('placeholders: toInputId produces a stable id', () => {
  assert.equal(toInputId('GITHUB_TOKEN'), 'github-token');
  assert.equal(toInputId('notion-token'), 'notion-token');
});
