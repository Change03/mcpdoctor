import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = fileURLToPath(new URL('../bin/mcpdoctor.js', import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

function run(args, opts = {}) {
  return spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', ...opts });
}

test('cli: --version and --help', () => {
  const version = run(['--version']);
  assert.equal(version.status, 0);
  assert.match(version.stdout, /mcpdoctor 1\.0\.0/);

  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /mcpdoctor convert/);
  assert.match(help.stdout, /claude-desktop/);
});

test('cli: doctor exits 1 on an error and prints a score', () => {
  const result = run(['doctor', fixture('.cursor/mcp.json'), '--no-color']);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /score \d+\/100/);
  assert.match(result.stdout, /SEC001/);
});

test('cli: doctor --json is machine readable', () => {
  const result = run(['doctor', fixture('.cursor/mcp.json'), '--json']);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.client, 'cursor');
  assert.ok(Array.isArray(parsed.findings));
  assert.ok(parsed.findings.some((f) => f.code === 'SEC001'));
});

test('cli: doctor on a clean file exits 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcpdoctor-'));
  const file = join(dir, 'mcp.json');
  writeFileSync(file, JSON.stringify({ mcpServers: { a: { command: 'npx', args: ['-y', 'pkg@1.0.0'] } } }));
  const result = run(['doctor', file, '--no-color']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /100\/100/);
});

test('cli: convert writes the target file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcpdoctor-'));
  const out = join(dir, 'mcp.json');
  const result = run(['convert', fixture('.mcp.json'), '--from', 'claude-code', '--to', 'vscode', '-o', out]);
  assert.equal(result.status, 0, result.stderr);
  const doc = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(doc.servers.github);
  assert.equal(doc.servers.linear.type, 'http');
  assert.ok(Array.isArray(doc.inputs));
});

test('cli: convert reads stdin and prints the config', () => {
  const text = readFileSync(fixture('claude_desktop_config.json'), 'utf8');
  const result = run(['convert', '-', '--from', 'claude-desktop', '--to', 'codex'], { input: text });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\[mcp_servers\.github\]/);
  assert.match(result.stdout, /command = "npx"/);
});

test('cli: convert refuses an ambiguous source without --from', () => {
  const text = readFileSync(fixture('.mcp.json'), 'utf8');
  const result = run(['convert', '-', '--to', 'vscode'], { input: text });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--from/);
});

test('cli: unknown command exits 64', () => {
  const result = run(['frobnicate']);
  assert.equal(result.status, 64);
  assert.match(result.stderr, /Unknown command/);
});
