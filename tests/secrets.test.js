import test from 'node:test';
import assert from 'node:assert/strict';

import { findSecrets, maskSecret, suggestEnvName } from '../src/core/secrets.js';

test('secrets: finds a GitHub PAT', () => {
  const hits = findSecrets(`GITHUB_TOKEN=ghp_${'R2hX9pQ4mK7vT1sL8nB3cD6fG0jH5kM2aP1z'}`);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'github-pat');
  assert.equal(hits[0].severity, 'error');
});

test('secrets: finds OpenAI, Anthropic, Slack, Google and AWS keys', () => {
  const text = [
    'sk-proj-abcdefghijklmnopqrstuvwx',
    'sk-ant-api03-abcdefghijklmnopqrstuvwx',
    'xoxb-123456789012-abcdefghijkl',
    // Split so secret scanners do not flag these fake test fixtures.
    'AIza' + 'SyA1234567890abcdefghijklmnopqrstuv',
    'AKIA' + 'IOSFODNN7EXAMPLE',
  ].join('\n');
  const ids = findSecrets(text).map((h) => h.id);
  assert.ok(ids.includes('openai'));
  assert.ok(ids.includes('anthropic'));
  assert.ok(ids.includes('slack'));
  assert.ok(ids.includes('google'));
  assert.ok(ids.includes('aws-akid'));
});

test('secrets: finds a literal Bearer token but not a placeholder', () => {
  assert.equal(findSecrets('Authorization: Bearer abcdefghijklmnopqrstuvwxyz12345').length, 1);
  assert.equal(findSecrets('Authorization: Bearer ${TOKEN}').length, 0);
});

test('secrets: finds a password inside a connection URL', () => {
  const hits = findSecrets('postgresql://app:pa55word@localhost:5432/app');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'url-credential');
});

test('secrets: finds a JWT and a private key header', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
  assert.ok(findSecrets(jwt).some((h) => h.id === 'jwt'));
  assert.ok(findSecrets('-----BEGIN RSA PRIVATE KEY-----').some((h) => h.id === 'private-key'));
});

test('secrets: does not flag short values or redacted output', () => {
  assert.equal(findSecrets('sk-short').length, 0);
  assert.equal(findSecrets('ghp_********************').length, 0);
});

test('secrets: mask keeps the shape but not the value', () => {
  const masked = maskSecret(`ghp_${'R2hX9pQ4mK7vT1sL8nB3cD6fG0jH5kM2aP1z'}`);
  assert.ok(!masked.includes('R2hX9pQ4'));
  assert.ok(masked.startsWith('ghp_'));
  assert.equal(maskSecret('abc'), '***');
});

test('secrets: suggests a stable env name', () => {
  assert.equal(suggestEnvName('github', 'env.GITHUB_TOKEN', 'github-pat'), 'GITHUB_TOKEN');
  assert.equal(suggestEnvName('my server', 'headers.Authorization', 'bearer'), 'AUTH_TOKEN');
});
