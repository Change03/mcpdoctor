import test from 'node:test';
import assert from 'node:assert/strict';

import { parseJsonc, stripJsonc, lineCol } from '../src/core/jsonc.js';

test('jsonc: parses strict JSON', () => {
  const result = parseJsonc('{"mcpServers":{"a":{"command":"npx"}}}');
  assert.equal(result.ok, true);
  assert.equal(result.value.mcpServers.a.command, 'npx');
  assert.equal(result.comments.length, 0);
  assert.equal(result.trailingCommas.length, 0);
});

test('jsonc: tolerates line comments and trailing commas', () => {
  const text = `{
    // the github server
    "a": { "command": "npx", "args": ["-y", "pkg"], },
  }`;
  const result = parseJsonc(text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.a.args, ['-y', 'pkg']);
  assert.equal(result.comments.length, 1);
  assert.equal(result.trailingCommas.length, 2);
});

test('jsonc: tolerates block comments and keeps newlines for positions', () => {
  const text = '{\n/* header\n   comment */\n"a": 1\n}';
  const result = parseJsonc(text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { a: 1 });
  assert.equal(result.comments[0].line, 2);
  const { clean } = stripJsonc(text);
  assert.equal(clean.split('\n').length, text.split('\n').length);
});

test('jsonc: does not treat a comma inside a string as a trailing comma', () => {
  const text = '{"a": "x,y}", "b": 1}';
  const result = parseJsonc(text);
  assert.equal(result.ok, true);
  assert.equal(result.value.a, 'x,y}');
  assert.equal(result.trailingCommas.length, 0);
});

test('jsonc: escapes inside strings survive stripping', () => {
  const text = '{"a": "line\\n// not a comment\\"", "b": 2}';
  const result = parseJsonc(text);
  assert.equal(result.ok, true);
  assert.equal(result.value.b, 2);
  assert.equal(result.comments.length, 0);
});

test('jsonc: reports a line and column for a real syntax error', () => {
  const result = parseJsonc('{\n  "a": 1\n  "b": 2\n}');
  assert.equal(result.ok, false);
  assert.equal(typeof result.error.line, 'number');
  assert.equal(result.error.line, 3);
});

test('jsonc: strips a BOM', () => {
  const result = parseJsonc('\uFEFF{"a":1}');
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { a: 1 });
});

test('lineCol counts from 1', () => {
  assert.deepEqual(lineCol('ab\ncd', 0), { line: 1, column: 1 });
  assert.deepEqual(lineCol('ab\ncd', 3), { line: 2, column: 1 });
  assert.deepEqual(lineCol('ab\ncd', 4), { line: 2, column: 2 });
});

test('jsonc: empty input is an error, not a crash', () => {
  const result = parseJsonc('');
  assert.equal(result.ok, false);
  assert.ok(result.error.message.length > 0);
});
