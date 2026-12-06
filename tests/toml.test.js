import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseToml, stringifyToml } from '../src/core/toml.js';

const fixture = readFileSync(new URL('../fixtures/config.toml', import.meta.url), 'utf8');

test('toml: parses a Codex config', () => {
  const parsed = parseToml(fixture);
  assert.equal(parsed.ok, true, parsed.error && parsed.error.message);
  assert.equal(parsed.value.model, 'gpt-5-codex');
  assert.equal(parsed.value.mcp_servers.github.command, 'npx');
  assert.deepEqual(parsed.value.mcp_servers.github.args, ['-y', '@modelcontextprotocol/server-github@2025.4.8']);
  assert.deepEqual(parsed.value.mcp_servers.github.env_vars, ['GITHUB_TOKEN']);
  assert.equal(parsed.value.mcp_servers.github.startup_timeout_sec, 20);
  assert.equal(parsed.value.mcp_servers.context7.args.length, 2);
  assert.equal(parsed.value.mcp_servers['remote-search'].env_http_headers.Authorization, 'SEARCH_TOKEN');
});

test('toml: inline tables, nested tables and dotted keys', () => {
  const parsed = parseToml('[a]\nb = { x = 1, y = "two" }\n[a.c]\nd = true\n');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, { a: { b: { x: 1, y: 'two' }, c: { d: true } } });
});

test('toml: strings with escapes and literal strings', () => {
  const parsed = parseToml('a = "x\\ty\\"z"\nb = \'C:\\path\'\n');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.a, 'x\ty"z');
  assert.equal(parsed.value.b, 'C:\\path');
});

test('toml: rejects a trailing comma in an inline table with a line number', () => {
  const parsed = parseToml('[a]\nb = { x = 1, }\n');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error.line, 2);
});

test('toml: rejects an unterminated string', () => {
  const parsed = parseToml('a = "oops\n');
  assert.equal(parsed.ok, false);
  assert.match(parsed.error.message, /Unterminated string/);
});

test('toml: rejects a duplicate key', () => {
  const parsed = parseToml('a = 1\na = 2\n');
  assert.equal(parsed.ok, false);
  assert.match(parsed.error.message, /Duplicate key/);
});

test('toml: comments are ignored', () => {
  const parsed = parseToml('# top\na = 1 # inline\n');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, { a: 1 });
});

test('toml: writer round-trips a mcp_servers object', () => {
  const doc = {
    mcp_servers: {
      github: { command: 'npx', args: ['-y', 'pkg@1.0.0'], env: { TOKEN: 'x' }, env_vars: ['GITHUB_TOKEN'] },
      remote: { url: 'https://mcp.example.com/mcp', env_http_headers: { Authorization: 'TOKEN' } },
    },
  };
  const text = stringifyToml(doc);
  const back = parseToml(text);
  assert.equal(back.ok, true, back.error && back.error.message);
  assert.deepEqual(back.value, doc);
});

test('toml: writer quotes keys and strings that need it', () => {
  const text = stringifyToml({ mcp_servers: { 'my server': { command: 'npx', args: ['say "hi"'] } } });
  const back = parseToml(text);
  assert.equal(back.ok, true);
  assert.equal(back.value.mcp_servers['my server'].args[0], 'say "hi"');
});
