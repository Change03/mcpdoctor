/**
 * The doctor: schema, security and portability checks for an MCP config.
 *
 * Every finding has a stable code, a severity and a hint that names the fix.
 * Nothing here needs the network and nothing sends the config anywhere.
 *
 * Zero dependencies, browser-safe.
 */

import { CLIENTS } from './formats.js';
import { findSecrets, maskSecret } from './secrets.js';
import { requiredVariables } from './placeholders.js';

const URL_RE = /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', 'host.docker.internal']);

const DANGEROUS_FLAGS = [
  { flag: '--dangerously-skip-permissions', why: 'skips every tool approval prompt' },
  { flag: '--dangerously-bypass-approvals-and-sandbox', why: 'removes approvals and the sandbox' },
  { flag: '--allow-all', why: 'grants every tool permission' },
  { flag: '--yolo', why: 'disables approval prompts' },
  { flag: '--no-sandbox', why: 'removes the process sandbox' },
  { flag: '--trust-all-tools', why: 'trusts every tool without asking' },
];

const SEVERITY_WEIGHT = { error: 12, warning: 4, info: 1 };

function f(code, severity, message, extra = {}) {
  return { code, severity, message, ...extra };
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Collect every string value in a server with its dotted path. */
function stringValues(server) {
  const out = [];
  const walk = (value, path) => {
    if (typeof value === 'string') out.push({ path, value });
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`));
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(server.command, server.command !== undefined ? 'command' : '');
  for (const key of ['args', 'env', 'url', 'headers', 'extras']) {
    if (server[key] !== undefined) walk(server[key], key);
  }
  return out.filter((entry) => entry.path);
}

/**
 * Diagnose a loaded config.
 *
 * @param {object} loaded result of loadConfig()
 * @param {object} options { env: Set<string>, target?: string }
 */
export function diagnose(loaded, options = {}) {
  const findings = [];
  const clientId = loaded.clientId;
  const client = CLIENTS[clientId];
  const knownEnv = options.env || null;

  if (!loaded.ok) {
    findings.push(
      f('SYN001', 'error', `${client.format === 'toml' ? 'TOML' : 'JSON'} syntax error${loaded.error.line ? ` at line ${loaded.error.line}` : ''}: ${loaded.error.message}`, {
        line: loaded.error.line,
        hint: client.format === 'toml' ? 'TOML is strict: no trailing commas, every string needs quotes.' : 'Run "mcpdoctor doctor --fix-safe" or fix the line above; trailing commas and comments are the usual cause.',
      }),
    );
    return summarize(findings, { clientId, serverCount: 0, servers: {} });
  }

  for (const issue of loaded.issues) findings.push({ ...issue });

  if (loaded.comments && loaded.comments.length) {
    findings.push(
      f('SYN002', 'warning', `${loaded.comments.length} comment${loaded.comments.length > 1 ? 's' : ''} in the file (first at line ${loaded.comments[0].line}).`, {
        hint: 'Claude Desktop and Codex parse strict JSON/TOML; comments make the whole file fail to load there. Keep them in a .jsonc copy.',
      }),
    );
  }
  if (loaded.trailingCommas && loaded.trailingCommas.length) {
    findings.push(
      f('SYN003', 'warning', `${loaded.trailingCommas.length} trailing comma${loaded.trailingCommas.length > 1 ? 's' : ''} (first at line ${loaded.trailingCommas[0].line}).`, {
        hint: 'Valid in VS Code and Cursor, a parse error in Claude Desktop and Codex. `mcpdoctor fix` removes them.',
      }),
    );
  }

  const names = Object.keys(loaded.servers);
  if (names.length === 0) {
    findings.push(f('SYN004', 'warning', 'The config defines no MCP servers.', { hint: `Add at least one entry under "${client.topology}".` }));
  }

  const lower = new Map();
  for (const name of names) {
    const key = name.toLowerCase();
    if (lower.has(key)) {
      findings.push(f('SCH012', 'warning', `Server names "${lower.get(key)}" and "${name}" differ only by case.`, { server: name, hint: 'Clients key servers by name; a case change silently creates a second server.' }));
    } else {
      lower.set(key, name);
    }
  }

  for (const server of Object.values(loaded.servers)) {
    checkServer(server, clientId, findings, knownEnv);
  }

  if (options.target && CLIENTS[options.target]) {
    const target = CLIENTS[options.target];
    for (const server of Object.values(loaded.servers)) {
      if (!target.transports.includes(server.transport)) {
        findings.push(
          f('PRT001', 'warning', `"${server.name}" (${server.transport}) cannot run in ${target.label}.`, {
            server: server.name,
            hint: `Supported transports there: ${target.transports.join(', ')}.`,
          }),
        );
      }
      if (server.transport === 'stdio' && !target.supportsVariables) {
        if (JSON.stringify(server.env || {}).includes('${') || JSON.stringify(server.args || []).includes('${')) {
          findings.push(
            f('PRT002', 'warning', `"${server.name}" relies on variables, which ${target.label} does not expand.`, {
              server: server.name,
              hint: 'Inline the value or run through a wrapper that reads the environment.',
            }),
          );
        }
      }
    }
  }

  return summarize(findings, { clientId, serverCount: names.length, servers: loaded.servers });
}

function checkServer(server, clientId, out, knownEnv) {
  const name = server.name;
  const client = CLIENTS[clientId];
  const base = { server: name };

  if (server.transport === 'stdio') {
    if (server.command === undefined || server.command === null || server.command === '') {
      out.push(f('SCH002', 'error', `"${name}" has no command, so there is nothing to start.`, { ...base, hint: 'A stdio server needs "command" (and usually "args").' }));
    } else if (typeof server.command !== 'string') {
      out.push(f('SCH003', 'error', `"${name}".command must be a string.`, base));
    } else if (/\s/.test(server.command.trim()) && !Array.isArray(server.args)) {
      out.push(
        f('SCH013', 'error', `"${name}".command contains spaces ("${server.command}").`, {
          ...base,
          hint: 'Commands are spawned directly, not through a shell. Split it: "command": "npx", "args": ["-y", "pkg"].',
        }),
      );
    }
  }

  if (server.args !== undefined) {
    if (!Array.isArray(server.args)) {
      out.push(f('SCH004', 'error', `"${name}".args must be an array of strings.`, base));
    } else {
      server.args.forEach((arg, i) => {
        if (typeof arg !== 'string') out.push(f('SCH004', 'error', `"${name}".args[${i}] is not a string.`, base));
        else if (arg.trim() === '') out.push(f('SCH011', 'info', `"${name}".args[${i}] is an empty string.`, { ...base, hint: 'Empty arguments are passed through and confuse most servers.' }));
      });
    }
  }

  if (server.env !== undefined) {
    if (!server.env || typeof server.env !== 'object' || Array.isArray(server.env)) {
      out.push(f('SCH005', 'error', `"${name}".env must be an object of string values.`, base));
    } else {
      for (const [key, value] of Object.entries(server.env)) {
        if (typeof value !== 'string') out.push(f('SCH005', 'error', `"${name}".env.${key} is ${typeof value}, not a string.`, base));
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) out.push(f('SCH016', 'warning', `"${name}".env key "${key}" is not a valid environment variable name.`, base));
      }
    }
  }

  if (server.transport === 'http' || server.transport === 'sse') {
    if (typeof server.url !== 'string' || server.url === '') {
      out.push(f('SCH006', 'error', `"${name}" is a ${server.transport} server without a url.`, base));
    } else if (!URL_RE.test(server.url)) {
      out.push(f('SCH007', 'error', `"${name}".url is not an absolute URL: "${server.url}".`, { ...base, hint: 'Include the scheme, e.g. https://mcp.example.com/mcp.' }));
    } else if (server.url.startsWith('http://')) {
      const host = hostOf(server.url);
      if (!LOCAL_HOSTS.has(host)) {
        out.push(f('SEC022', 'error', `"${name}" talks to ${host} over plain HTTP.`, { ...base, hint: 'Tokens and tool results travel in clear text. Use https:// or a local proxy.' }));
      }
    }
  }

  if (server.command !== undefined && server.url !== undefined) {
    out.push(f('SCH009', 'warning', `"${name}" has both command and url; clients disagree on which one wins.`, { ...base, hint: 'Keep command for stdio, url for remote.' }));
  }

  if (server.transport && !['stdio', 'http', 'sse'].includes(server.transport)) {
    out.push(f('SCH008', 'error', `"${name}" has an unknown transport "${server.transport}".`, { ...base, hint: 'Expected stdio, http or sse.' }));
  }

  if (client && client.keys && !['claude-desktop', 'claude-code', 'cursor', 'vscode', 'codex'].includes(clientId)) {
    // unreachable, kept for clarity
  }
  if (client) {
    const allowed = new Set(client.keys);
    for (const key of Object.keys(server.extras || {})) {
      if (!allowed.has(key) && ['disabled', 'autoApprove', 'timeout'].includes(key) === false) {
        out.push(f('SCH010', 'info', `"${name}" has an unrecognised key "${key}".`, { ...base, hint: `${client.label} ignores keys it does not know.` }));
      }
    }
  }

  // Secrets: scan every string, then name the exact path.
  for (const { path, value } of stringValues(server)) {
    for (const hit of findSecrets(value)) {
      out.push(
        f('SEC001', 'error', `Hardcoded ${hit.label} in "${name}".${path} (${maskSecret(hit.value)}).`, {
          ...base,
          path,
          secretId: hit.id,
          hint: 'Anyone with this file has the credential. Move it to ${ENV_VAR} and rotate the token.',
        }),
      );
    }
  }

  const args = Array.isArray(server.args) ? server.args : [];
  for (const { flag, why } of DANGEROUS_FLAGS) {
    if (args.some((arg) => typeof arg === 'string' && arg === flag)) {
      out.push(f('SEC020', 'warning', `"${name}" passes ${flag}, which ${why}.`, { ...base, hint: 'Grant the specific tools you need instead of blanket approval.' }));
    }
  }

  const pkgRunner = typeof server.command === 'string' ? server.command.replace(/\.(cmd|exe)$/i, '') : '';
  if (['npx', 'uvx', 'bunx', 'pnpx'].includes(pkgRunner)) {
    const pkg = args.find((arg) => typeof arg === 'string' && !arg.startsWith('-'));
    const hasVersionPin = pkg ? pkg.lastIndexOf('@') > 0 : false;
    if (pkg && !hasVersionPin) {
      out.push(f('SEC024', 'info', `"${name}" runs "${pkg}" without a version pin.`, { ...base, hint: `Pin it: ${pkg}@1.2.3 — an unpinned MCP server is code you did not review, updated without you.` }));
    }
  }

  if (/server-filesystem/.test(args.join(' ')) || server.name.toLowerCase().includes('filesystem')) {
    const roots = args.filter((arg) => typeof arg === 'string' && !arg.startsWith('-') && (arg === '/' || /^[A-Za-z]:\\?$/.test(arg) || arg === '~'));
    if (roots.length) {
      out.push(f('SEC023', 'warning', `"${name}" exposes the whole filesystem root (${roots.join(', ')}).`, { ...base, hint: 'Give the server the narrowest directory it needs.' }));
    }
  }

  if (server.env && typeof server.env.NODE_TLS_REJECT_UNAUTHORIZED === 'string' && server.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0') {
    // 0 is the dangerous value, not a safe one
  }
  if (server.env && String(server.env.NODE_TLS_REJECT_UNAUTHORIZED) === '0') {
    out.push(f('SEC025', 'error', `"${name}" sets NODE_TLS_REJECT_UNAUTHORIZED=0.`, { ...base, hint: 'This disables certificate checks for every request in that process.' }));
  }

  // Variables that nothing defines.
  const declared = new Set([...(knownEnv || []), ...Object.keys(server.env || {})]);
  const envVarsDeclared = new Set(Array.isArray(server.envVars) ? server.envVars : []);
  for (const varName of requiredVariables(server)) {
    if (envVarsDeclared.has(varName)) continue;
    if (declared.has(varName)) continue;
    const unknownEnvironment = knownEnv === null;
    out.push(
      f(
        'PLH001',
        unknownEnvironment ? 'info' : 'warning',
        unknownEnvironment
          ? `"${name}" needs \${${varName}} from the environment.`
          : `"${name}" uses \${${varName}} but nothing defines it.`,
        {
          ...base,
          variable: varName,
          hint: `Export ${varName} before starting ${client.label}, or add it to the env block.`,
        },
      ),
    );
  }
}

function summarize(findings, meta) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const item of findings) counts[item.severity] = (counts[item.severity] || 0) + 1;
  const penalty = counts.error * SEVERITY_WEIGHT.error + counts.warning * SEVERITY_WEIGHT.warning + counts.info * SEVERITY_WEIGHT.info;
  const score = Math.max(0, 100 - penalty);
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  const order = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || String(a.server || '').localeCompare(String(b.server || '')) || a.code.localeCompare(b.code));
  return { score, grade, counts, findings, ...meta };
}

const ICONS = { error: '✖', warning: '▲', info: 'ℹ' };

/** Plain-text rendering for the terminal. */
export function formatReport(result, { color = false, file = '', version = '' } = {}) {
  const c = {
    red: (s) => (color ? `\x1b[31m${s}\x1b[0m` : s),
    yellow: (s) => (color ? `\x1b[33m${s}\x1b[0m` : s),
    dim: (s) => (color ? `\x1b[2m${s}\x1b[0m` : s),
    bold: (s) => (color ? `\x1b[1m${s}\x1b[0m` : s),
    green: (s) => (color ? `\x1b[32m${s}\x1b[0m` : s),
  };
  const lines = [];
  const client = CLIENTS[result.clientId];
  lines.push(c.bold(`MCPDoctor${version ? ` ${version}` : ''}`) + (file ? c.dim(`  ${file}`) : ''));
  lines.push(`${client.label} · ${result.serverCount} server${result.serverCount === 1 ? '' : 's'} · ${c.bold(`score ${result.score}/100 (${result.grade})`)}`);
  const summary = [`${result.counts.error} error${result.counts.error === 1 ? '' : 's'}`, `${result.counts.warning} warning${result.counts.warning === 1 ? '' : 's'}`, `${result.counts.info} note${result.counts.info === 1 ? '' : 's'}`];
  lines.push(summary.join(' · '));
  lines.push('');

  if (!result.findings.length) {
    lines.push(c.green('No problems found. The file parses, every server is complete, and no literal credential is in it.'));
    return lines.join('\n');
  }

  for (const item of result.findings) {
    const icon = ICONS[item.severity] || '-';
    const paint = item.severity === 'error' ? c.red : item.severity === 'warning' ? c.yellow : c.dim;
    const where = [item.server, item.path].filter(Boolean).join(' ');
    lines.push(`${paint(icon)} ${c.bold(item.code)}${where ? `  ${where}` : ''}`);
    lines.push(`   ${item.message}`);
    if (item.hint) lines.push(c.dim(`   → ${item.hint}`));
  }
  return lines.join('\n');
}
