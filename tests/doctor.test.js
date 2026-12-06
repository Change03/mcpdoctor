import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { loadConfig } from '../src/core/config.js';
import { diagnose, formatReport } from '../src/core/doctor.js';

const read = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

function check(client, text, options = {}) {
  return diagnose(loadConfig(client, text), options);
}

function codes(result) {
  return result.findings.map((f) => f.code);
}

test('doctor: flags a hardcoded GitHub token as an error', () => {
  const token = `ghp_${'R2hX9pQ4mK7vT1sL8nB3cD6fG0jH5kM2aP1z'}`;
  const text = JSON.stringify({ mcpServers: { github: { command: 'npx', args: ['-y', 'pkg@1.0.0'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: token } } } });
  const result = check('claude-desktop', text);
  const secret = result.findings.find((f) => f.code === 'SEC001');
  assert.ok(secret, 'SEC001 present');
  assert.equal(secret.severity, 'error');
  assert.equal(secret.server, 'github');
  assert.ok(result.score < 100);
  assert.equal(result.grade, 'B');
});

test('doctor: flags comments and trailing commas in a JSONC file', () => {
  const result = check('cursor', read('.cursor/mcp.json'));
  assert.ok(codes(result).includes('SYN002'));
  assert.ok(codes(result).includes('SYN003'));
});

test('doctor: flags a password inside a connection string', () => {
  const result = check('cursor', read('.cursor/mcp.json'));
  const secret = result.findings.find((f) => f.code === 'SEC001');
  assert.ok(secret);
  assert.ok(secret.path.includes('args'));
});

test('doctor: undefined variables are warnings, defined ones are not', () => {
  const text = read('.mcp.json');
  const without = check('claude-code', text, { env: new Set(['LINEAR_TOKEN']) });
  assert.deepEqual(without.findings.filter((f) => f.code === 'PLH001').map((f) => f.variable), ['GITHUB_TOKEN']);

  const withAll = check('claude-code', text, { env: new Set(['LINEAR_TOKEN', 'GITHUB_TOKEN']) });
  assert.equal(withAll.findings.filter((f) => f.code === 'PLH001').length, 0);
});

test('doctor: reports a JSON syntax error with a line', () => {
  const result = check('cursor', '{\n "mcpServers": {\n   "a": {"command": "npx" "args": []}\n }\n}');
  assert.equal(result.counts.error > 0, true);
  assert.equal(result.findings[0].code, 'SYN001');
  assert.equal(result.findings[0].line, 3);
});

test('doctor: reports a TOML syntax error with a line', () => {
  const result = check('codex', '[mcp_servers.a]\ncommand = "npx"\nargs = ["-y",\n');
  assert.equal(result.findings[0].code, 'SYN001');
  assert.equal(result.findings[0].line, 3);
});

test('doctor: stdio without a command is an error', () => {
  const result = check('cursor', '{"mcpServers":{"a":{"args":["-y","pkg"]}}}');
  assert.ok(codes(result).includes('SCH002'));
});

test('doctor: a command with spaces is an error', () => {
  const result = check('cursor', '{"mcpServers":{"a":{"command":"npx -y pkg"}}}');
  const hit = result.findings.find((f) => f.code === 'SCH013');
  assert.ok(hit);
  assert.equal(hit.severity, 'error');
});

test('doctor: remote without url is an error', () => {
  const result = check('vscode', '{"servers":{"a":{"type":"http"}}}');
  assert.ok(codes(result).includes('SCH006'));
});

test('doctor: plain http remote host is an error, localhost is not', () => {
  const remote = check('vscode', '{"servers":{"a":{"type":"http","url":"http://mcp.example.com/mcp"}}}');
  assert.ok(codes(remote).includes('SEC022'));
  const local = check('vscode', '{"servers":{"a":{"type":"http","url":"http://localhost:3000/mcp"}}}');
  assert.ok(!codes(local).includes('SEC022'));
});

test('doctor: invalid args and env types are errors', () => {
  const result = check('cursor', '{"mcpServers":{"a":{"command":"npx","args":"-y pkg","env":{"X":1}}}}');
  assert.ok(codes(result).includes('SCH004'));
  assert.ok(codes(result).includes('SCH005'));
});

test('doctor: names differing only by case are flagged', () => {
  const result = check('cursor', '{"mcpServers":{"GitHub":{"command":"npx"},"github":{"command":"npx"}}}');
  assert.ok(codes(result).includes('SCH012'));
});

test('doctor: unknown transport is an error', () => {
  const result = check('claude-code', '{"mcpServers":{"a":{"type":"websocket","url":"https://x.dev/mcp"}}}');
  assert.ok(codes(result).includes('SCH008'));
});

test('doctor: dangerous approval flags are warnings', () => {
  const result = check('claude-code', '{"mcpServers":{"a":{"type":"stdio","command":"claude","args":["--dangerously-skip-permissions"]}}}');
  const hit = result.findings.find((f) => f.code === 'SEC020');
  assert.ok(hit);
  assert.equal(hit.severity, 'warning');
});

test('doctor: an unpinned npx package is a note', () => {
  const result = check('cursor', '{"mcpServers":{"a":{"command":"npx","args":["-y","@modelcontextprotocol/server-fetch"]}}}');
  assert.ok(codes(result).includes('SEC024'));
});

test('doctor: a pinned npx package is not flagged', () => {
  const result = check('cursor', '{"mcpServers":{"a":{"command":"npx","args":["-y","@modelcontextprotocol/server-fetch@0.6.2"]}}}');
  assert.ok(!codes(result).includes('SEC024'));
});

test('doctor: NODE_TLS_REJECT_UNAUTHORIZED=0 is an error', () => {
  const result = check('cursor', '{"mcpServers":{"a":{"command":"node","env":{"NODE_TLS_REJECT_UNAUTHORIZED":"0"}}}}');
  assert.ok(codes(result).includes('SEC025'));
});

test('doctor: filesystem root exposure is a warning', () => {
  const result = check('cursor', '{"mcpServers":{"filesystem":{"command":"npx","args":["-y","@modelcontextprotocol/server-filesystem@1.0.0","/"]}}}');
  assert.ok(codes(result).includes('SEC023'));
});

test('doctor: target portability warns when a remote server cannot run there', () => {
  const result = check('claude-code', read('.mcp.json'), { target: 'claude-desktop', env: new Set(['GITHUB_TOKEN', 'LINEAR_TOKEN']) });
  assert.ok(codes(result).includes('PRT001'));
});

test('doctor: a clean config scores 100', () => {
  const clean = JSON.stringify({
    mcpServers: {
      filesystem: {
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem@2025.8.1', '/Users/dev/projects'],
      },
      linear: {
        type: 'http',
        url: 'https://mcp.linear.app/mcp',
        headers: { Authorization: 'Bearer ${LINEAR_TOKEN}' },
      },
    },
  });
  const result = check('claude-code', clean, { env: new Set(['LINEAR_TOKEN']) });
  assert.deepEqual(result.findings, []);
  assert.equal(result.score, 100);
  assert.equal(result.grade, 'A');
});

test('doctor: findings are ordered errors first', () => {
  const result = check('cursor', read('.cursor/mcp.json'));
  const severities = result.findings.map((f) => f.severity);
  const firstWarning = severities.indexOf('warning');
  assert.ok(severities.slice(0, firstWarning).every((s) => s === 'error'));
});

test('doctor: text report contains the score and each code', () => {
  const result = check('cursor', read('.cursor/mcp.json'));
  const text = formatReport(result, { file: '.cursor/mcp.json', version: '1.0.0' });
  assert.match(text, /MCPDoctor 1\.0\.0/);
  assert.match(text, /score \d+\/100/);
  assert.match(text, /SEC001/);
});
