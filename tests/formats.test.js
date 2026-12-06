import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { loadConfig } from '../src/core/config.js';
import { convert, identify } from '../src/core/convert.js';
import { CLIENT_IDS, parseToml } from '../src/core/index.js';

const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

const desktop = read('claude_desktop_config.json');
const code = read('.mcp.json');
const cursor = read('.cursor/mcp.json');
const vscode = read('.vscode/mcp.json');
const codex = read('config.toml');

test('formats: every client fixture loads', () => {
  const cases = [
    ['claude-desktop', desktop, 2],
    ['claude-code', code, 2],
    ['cursor', cursor, 2],
    ['vscode', vscode, 2],
    ['codex', codex, 3],
  ];
  for (const [client, text, count] of cases) {
    const loaded = loadConfig(client, text);
    assert.equal(loaded.ok, true, `${client}: ${loaded.error && loaded.error.message}`);
    assert.equal(Object.keys(loaded.servers).length, count, client);
  }
});

test('formats: cursor comments and trailing commas do not stop a load', () => {
  const loaded = loadConfig('cursor', cursor);
  assert.equal(loaded.comments.length, 1);
  assert.ok(loaded.trailingCommas.length >= 2);
  assert.equal(loaded.servers.postgres.transport, 'stdio');
  assert.equal(loaded.servers.sentry.transport, 'http');
  assert.equal(loaded.servers.sentry.headers.Authorization, 'Bearer ${SENTRY_TOKEN}');
});

test('formats: VS Code inputs become canonical variables', () => {
  const loaded = loadConfig('vscode', vscode);
  assert.equal(loaded.servers.notion.headers.Authorization, 'Bearer ${NOTION_TOKEN}');
});

test('formats: Codex env_vars become canonical env entries', () => {
  const loaded = loadConfig('codex', codex);
  assert.equal(loaded.servers.github.env.GITHUB_TOKEN, '${GITHUB_TOKEN}');
  assert.equal(loaded.servers['remote-search'].headers.Authorization, 'Bearer ${SEARCH_TOKEN}');
});

test('identify: filename wins', () => {
  assert.equal(identify(desktop, '/home/x/claude_desktop_config.json').client, 'claude-desktop');
  assert.equal(identify(code, '/proj/.mcp.json').client, 'claude-code');
  assert.equal(identify(vscode, '/proj/.vscode/mcp.json').client, 'vscode');
  assert.equal(identify(cursor, '/proj/.cursor/mcp.json').client, 'cursor');
  assert.equal(identify(codex, '/home/x/.codex/config.toml').client, 'codex');
});

test('identify: content identifies VS Code by "servers"', () => {
  const guess = identify('{"servers":{"a":{"command":"npx"}}}');
  assert.equal(guess.client, 'vscode');
});

test('identify: mcpServers is ambiguous and says which clients it could be', () => {
  const guess = identify('{"mcpServers":{}}');
  assert.equal(guess.client, null);
  assert.deepEqual(guess.candidates.sort(), ['claude-code', 'claude-desktop', 'cursor']);
});

test('convert: every source converts to every target and the output parses', () => {
  const sources = {
    'claude-desktop': desktop,
    'claude-code': code,
    cursor,
    vscode,
    codex,
  };
  let pairs = 0;
  for (const from of CLIENT_IDS) {
    for (const to of CLIENT_IDS) {
      const result = convert(sources[from], from, to);
      assert.equal(result.ok, true, `${from} → ${to}: ${result.error && result.error.message}`);
      // The output must parse back in the target dialect.
      if (to === 'codex') {
        const parsed = parseToml(result.content);
        assert.equal(parsed.ok, true, `codex output for ${from}: ${parsed.error && parsed.error.message}`);
        assert.ok(parsed.value.mcp_servers, `codex output for ${from} has mcp_servers`);
      } else {
        const back = loadConfig(to, result.content);
        assert.equal(back.ok, true, `${from} → ${to} reparse`);
        assert.notEqual(back.error, 'no-error');
      }
      pairs += 1;
    }
  }
  assert.equal(pairs, 25);
});

test('convert: Claude Desktop drops remote servers with an explanation', () => {
  const result = convert(code, 'claude-code', 'claude-desktop');
  assert.equal(result.ok, true);
  const doc = JSON.parse(result.content);
  assert.equal(doc.mcpServers.linear, undefined);
  assert.ok(doc.mcpServers.github);
  const warning = result.warnings.find((w) => w.code === 'CNV001');
  assert.ok(warning);
  assert.equal(warning.server, 'linear');
});

test('convert: Cursor → VS Code turns env placeholders into inputs', () => {
  const result = convert(cursor, 'cursor', 'vscode');
  const doc = JSON.parse(result.content);
  assert.equal(doc.servers.sentry.headers.Authorization, 'Bearer ${input:sentry-token}');
  const sentryInput = doc.inputs.find((i) => i.id === 'sentry-token');
  assert.equal(sentryInput.password, true);
});

test('convert: VS Code → Cursor turns inputs into env references', () => {
  const result = convert(vscode, 'vscode', 'cursor');
  const doc = JSON.parse(result.content);
  assert.equal(doc.mcpServers.notion.headers.Authorization, 'Bearer ${env:NOTION_TOKEN}');
});

test('convert: Claude Code → Codex uses env_vars, not ${VAR} inside env', () => {
  const result = convert(code, 'claude-code', 'codex');
  const parsed = parseToml(result.content);
  assert.deepEqual(parsed.value.mcp_servers.github.env_vars, ['GITHUB_TOKEN']);
  assert.equal(parsed.value.mcp_servers.github.env, undefined);
  assert.deepEqual(parsed.value.mcp_servers.linear.env_http_headers, { Authorization: 'LINEAR_TOKEN' });
});

test('convert: Codex → Claude Code restores the type field', () => {
  const result = convert(codex, 'codex', 'claude-code');
  const doc = JSON.parse(result.content);
  assert.equal(doc.mcpServers.github.type, 'stdio');
  assert.equal(doc.mcpServers['remote-search'].type, 'http');
  assert.equal(doc.mcpServers['remote-search'].headers.Authorization, 'Bearer ${SEARCH_TOKEN}');
  assert.equal(doc.mcpServers.github.startup_timeout_sec, 20);
});

test('convert: round trip Cursor → Cursor keeps names and headers', () => {
  const result = convert(cursor, 'cursor', 'cursor');
  const doc = JSON.parse(result.content);
  assert.deepEqual(Object.keys(doc.mcpServers).sort(), ['postgres', 'sentry']);
  assert.equal(doc.mcpServers.sentry.headers.Authorization, 'Bearer ${env:SENTRY_TOKEN}');
});

test('convert: a syntax error is reported, not thrown', () => {
  const result = convert('{"mcpServers": {', 'cursor', 'vscode');
  assert.equal(result.ok, false);
  assert.match(result.error.message, /parse error/);
});

test('convert: unknown clients are rejected', () => {
  assert.equal(convert('{}', 'nope', 'vscode').ok, false);
  assert.equal(convert('{}', 'vscode', 'nope').ok, false);
});
