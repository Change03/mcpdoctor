import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (entry.name.endsWith('.js')) out.push(path);
  }
  return out;
}

test('docs: every finding code in the source is documented in docs/RULES.md', () => {
  const rules = readFileSync(`${root}docs/RULES.md`, 'utf8');
  const codes = new Set();
  for (const file of sourceFiles(`${root}src`)) {
    const body = readFileSync(file, 'utf8');
    for (const match of body.matchAll(/\b(?:f|issue|warnings\.push)\(\s*\n?\s*'([A-Z]{3}\d{3})'/g)) codes.add(match[1]);
    for (const match of body.matchAll(/code:\s*'([A-Z]{3}\d{3})'/g)) codes.add(match[1]);
  }
  assert.ok(codes.size > 25, `expected a real code set, found ${codes.size}`);
  const missing = [...codes].filter((code) => !rules.includes(code));
  assert.deepEqual(missing, [], `undocumented codes: ${missing.join(', ')}`);
});
