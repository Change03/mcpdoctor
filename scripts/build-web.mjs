// Copy the browser-safe core into web/core so GitHub Pages can serve it as-is.
// The core has no node: imports, so this is a plain file copy plus a header.
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const from = `${root}src/core`;
const to = `${root}web/core`;

mkdirSync(to, { recursive: true });

for (const file of readdirSync(from)) {
  if (!file.endsWith('.js')) continue;
  const body = readFileSync(`${from}/${file}`, 'utf8');
  if (/from\s+['"]node:/.test(body)) throw new Error(`${file} imports a node: module and cannot run in the browser`);
  writeFileSync(`${to}/${file}`, body);
}

// version.js is small and only exports constants
cpSync(`${root}src/version.js`, `${to}/version.js`);

console.log(`Copied ${readdirSync(to).length} files into web/core`);
