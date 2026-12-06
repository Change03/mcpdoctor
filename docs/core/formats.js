/**
 * Client adapters: read a config document into one canonical server model and
 * write that model back out in another client's dialect.
 *
 * Canonical server:
 *   {
 *     name, transport: 'stdio' | 'http' | 'sse',
 *     command?, args?, env?, url?, headers?,
 *     extras: { ...unknown-but-preserved keys },
 *     sourceClient
 *   }
 *
 * Zero dependencies, browser-safe.
 */

import { parseToml, stringifyToml } from './toml.js';
import { parseJsonc } from './jsonc.js';
import { toCanonical, encodeForClient, collectPlaceholders } from './placeholders.js';

export const CLIENTS = {
  'claude-desktop': {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    short: 'Desktop',
    topology: 'mcpServers',
    format: 'json',
    fileNames: ['claude_desktop_config.json'],
    path: {
      mac: '~/Library/Application Support/Claude/claude_desktop_config.json',
      windows: '%APPDATA%\\Claude\\claude_desktop_config.json',
    },
    transports: ['stdio'],
    keys: ['command', 'args', 'env'],
    supportsVariables: false,
  },
  'claude-code': {
    id: 'claude-code',
    label: 'Claude Code',
    short: 'Code',
    topology: 'mcpServers',
    format: 'json',
    fileNames: ['.mcp.json'],
    path: { project: '.mcp.json', user: '~/.claude.json' },
    transports: ['stdio', 'http', 'sse'],
    keys: ['type', 'command', 'args', 'env', 'url', 'headers'],
    supportsVariables: true,
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    short: 'Cursor',
    topology: 'mcpServers',
    format: 'json',
    fileNames: ['.cursor/mcp.json', 'mcp.json'],
    path: { project: '.cursor/mcp.json', user: '~/.cursor/mcp.json' },
    transports: ['stdio', 'http', 'sse'],
    keys: ['command', 'args', 'env', 'url', 'headers'],
    supportsVariables: true,
  },
  vscode: {
    id: 'vscode',
    label: 'VS Code / Copilot',
    short: 'VS Code',
    topology: 'servers',
    format: 'json',
    fileNames: ['.vscode/mcp.json', 'mcp.json'],
    path: { project: '.vscode/mcp.json', user: 'settings.json → "mcp": { "servers": ... }' },
    transports: ['stdio', 'http'],
    keys: ['type', 'command', 'args', 'env', 'url', 'headers'],
    supportsVariables: true,
  },
  codex: {
    id: 'codex',
    label: 'OpenAI Codex',
    short: 'Codex',
    topology: 'mcp_servers',
    format: 'toml',
    fileNames: ['config.toml'],
    path: { user: '~/.codex/config.toml' },
    transports: ['stdio', 'http'],
    keys: ['command', 'args', 'env', 'env_vars', 'url', 'http_headers', 'env_http_headers', 'startup_timeout_sec'],
    supportsVariables: true,
  },
};

export const CLIENT_IDS = Object.keys(CLIENTS);

const UNIVERSAL_EXTRAS = new Set(['cwd', 'timeout', 'disabled', 'autoApprove', 'description', 'startup_timeout_sec', 'startup_timeout_ms']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function issue(code, severity, message, extra = {}) {
  return { code, severity, message, ...extra };
}

/** Normalise a raw JSON entry into the canonical model. */
function readJsonEntry(name, raw) {
  const entry = isObject(raw) ? raw : {};
  const extras = {};
  const known = new Set();
  for (const client of Object.values(CLIENTS)) for (const key of client.keys) known.add(key);

  for (const [key, value] of Object.entries(entry)) {
    if (!known.has(key)) extras[key] = value;
  }

  let transport = typeof entry.type === 'string' ? entry.type.toLowerCase() : null;
  if (!transport) {
    if (entry.url) transport = 'http';
    else transport = 'stdio';
  }

  const server = {
    name,
    transport,
    extras,
    sourceClient: 'json',
  };
  if (typeof entry.command === 'string') server.command = entry.command;
  else if (entry.command !== undefined) server.command = entry.command;

  if (entry.args !== undefined) server.args = entry.args;
  if (isObject(entry.env)) {
    server.env = {};
    for (const [k, v] of Object.entries(entry.env)) server.env[k] = toCanonical(v);
  } else if (entry.env !== undefined) {
    server.env = entry.env;
  }
  if (typeof entry.url === 'string') server.url = toCanonical(entry.url);
  if (isObject(entry.headers)) {
    server.headers = {};
    for (const [k, v] of Object.entries(entry.headers)) server.headers[k] = toCanonical(v);
  }
  if (Array.isArray(entry.env_vars)) {
    server.env = server.env || {};
    for (const key of entry.env_vars) {
      if (typeof key === 'string' && server.env[key] === undefined) server.env[key] = `\${${key}}`;
    }
    server.envVars = entry.env_vars.slice();
  }
  for (const [k, v] of Object.entries(entry.http_headers || {})) {
    server.headers = server.headers || {};
    server.headers[k] = toCanonical(v);
  }
  return server;
}

/**
 * Read a parsed document for a client.
 * @returns {{ servers: object, issues: Array }}
 */
export function readConfig(clientId, doc) {
  const client = CLIENTS[clientId];
  if (!client) throw new Error(`Unknown client: ${clientId}`);
  const issues = [];
  const servers = {};

  let container;
  if (clientId === 'vscode') {
    container = doc.servers || (isObject(doc.mcp) && doc.mcp.servers);
  } else {
    container = doc[client.topology];
  }

  if (!isObject(container)) {
    issues.push(
      issue('SCH000', 'error', `No "${client.topology}" object found for ${client.label}.`, {
        hint:
          clientId === 'vscode'
            ? 'VS Code expects {"servers": {...}} in .vscode/mcp.json.'
            : `Expected a top-level "${client.topology}" key.`,
      }),
    );
    return { servers, issues };
  }

  for (const [name, raw] of Object.entries(container)) {
    if (!isObject(raw)) {
      issues.push(issue('SCH001', 'error', `Server "${name}" is not an object.`, { server: name }));
      continue;
    }
    servers[name] = readJsonEntry(name, raw);
  }

  // VS Code input defaults feed back into the canonical model.
  if (clientId === 'vscode' && Array.isArray(doc.inputs)) {
    for (const input of doc.inputs) {
      if (!isObject(input) || typeof input.id !== 'string') continue;
      const varName = input.id.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      for (const server of Object.values(servers)) {
        for (const [key, val] of Object.entries(server.env || {})) {
          if (typeof val === 'string' && val.includes(`\${${varName}}`) && typeof input.default === 'string') {
            server.env[key] = val.replace(`\${${varName}}`, `\${${varName}:-${input.default}}`);
          }
        }
      }
    }
  }

  return { servers, issues };
}

/** Read a TOML (Codex) document. */
export function readCodex(doc) {
  const client = CLIENTS.codex;
  const issues = [];
  const servers = {};
  const container = doc[client.topology];
  if (!isObject(container)) {
    issues.push(
      issue('SCH000', 'error', 'No "[mcp_servers.*]" tables found for Codex.', {
        hint: 'Codex reads ~/.codex/config.toml, with one [mcp_servers.<name>] table per server.',
      }),
    );
    return { servers, issues };
  }
  for (const [name, raw] of Object.entries(container)) {
    if (!isObject(raw)) {
      issues.push(issue('SCH001', 'error', `Server "${name}" is not a table.`, { server: name }));
      continue;
    }
    const entry = {};
    const known = new Set(client.keys);
    for (const [k, v] of Object.entries(raw)) {
      if (!known.has(k)) entry[k] = v;
    }
    const server = {
      name,
      transport: raw.command ? 'stdio' : raw.url ? 'http' : 'stdio',
      extras: entry,
      sourceClient: 'codex',
    };
    if (typeof raw.command === 'string') server.command = raw.command;
    if (Array.isArray(raw.args)) server.args = raw.args;
    if (isObject(raw.env)) {
      server.env = {};
      for (const [k, v] of Object.entries(raw.env)) server.env[k] = toCanonical(v);
    }
    if (raw.startup_timeout_sec !== undefined) server.extras.startup_timeout_sec = raw.startup_timeout_sec;
    if (Array.isArray(raw.env_vars)) {
      server.env = server.env || {};
      for (const key of raw.env_vars) {
        if (typeof key === 'string' && server.env[key] === undefined) server.env[key] = `\${${key}}`;
      }
      server.envVars = raw.env_vars.slice();
    }
    if (typeof raw.url === 'string') server.url = toCanonical(raw.url);
    const headers = { ...(raw.http_headers || {}) };
    for (const [h, envName] of Object.entries(raw.env_http_headers || {})) {
      if (typeof envName === 'string') headers[h] = `Bearer \${${envName}}`;
    }
    if (Object.keys(headers).length) {
      server.headers = {};
      for (const [k, v] of Object.entries(headers)) server.headers[k] = toCanonical(v);
    }
    servers[name] = server;
  }
  return { servers, issues };
}

/**
 * Detect which client a document belongs to.
 * @returns {{ format: 'json'|'toml'|'unknown', client: string|null, candidates: string[], doc, error }}
 */
export function detectClient(text, fileName = '') {
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
  const base = String(fileName).split(/[\\/]/).pop() || '';

  if (trimmed === '') return { format: 'unknown', client: null, candidates: [], doc: null, error: 'Empty input.' };

  if (base === 'claude_desktop_config.json') return { format: 'json', client: 'claude-desktop', candidates: ['claude-desktop'], doc: null, error: null };
  if (base === '.mcp.json') return { format: 'json', client: 'claude-code', candidates: ['claude-code'], doc: null, error: null };
  if (base === 'config.toml') return { format: 'toml', client: 'codex', candidates: ['codex'], doc: null, error: null };
  if (base === 'mcp.json' && /[\\/]\.cursor[\\/]/.test(fileName)) return { format: 'json', client: 'cursor', candidates: ['cursor'], doc: null, error: null };
  if (base === 'mcp.json' && /[\\/]\.vscode[\\/]/.test(fileName)) return { format: 'json', client: 'vscode', candidates: ['vscode'], doc: null, error: null };

  if (trimmed.startsWith('{')) {
    let doc;
    try {
      doc = JSON.parse(trimmed.replace(/^\uFEFF/, ''));
    } catch {
      const lenient = parseJsonc(trimmed);
      if (!lenient.ok) return { format: 'json', client: null, candidates: [], doc: null, error: null };
      doc = lenient.value;
    }
    if (isObject(doc.servers) || (isObject(doc.mcp) && isObject(doc.mcp.servers))) {
      return { format: 'json', client: 'vscode', candidates: ['vscode'], doc, error: null };
    }
    if (isObject(doc.mcpServers)) {
      const candidates = ['claude-desktop', 'claude-code', 'cursor'];
      return { format: 'json', client: null, candidates, doc, error: null };
    }
    return { format: 'json', client: null, candidates: [], doc, error: null };
  }

  if (/^\s*(\[|#|[A-Za-z0-9_-]+\s*=)/m.test(trimmed)) {
    return { format: 'toml', client: 'codex', candidates: ['codex'], doc: null, error: null };
  }
  return { format: 'unknown', client: null, candidates: [], doc: null, error: 'Unrecognised format.' };
}

/** Convert `servers` into a strict JSON document for a JSON client. */
function writeJson(clientId, servers) {
  const client = CLIENTS[clientId];
  const warnings = [];
  const out = {};
  const inputs = new Map();

  for (const server of Object.values(servers)) {
    if (!client.transports.includes(server.transport)) {
      if (clientId === 'claude-desktop' && server.transport !== 'stdio') {
        warnings.push(
          issue('CNV001', 'warning', `"${server.name}" is a remote (${server.transport}) server; Claude Desktop only launches stdio servers, so it was left out.`, {
            server: server.name,
            hint: `Run it through a stdio proxy (for example mcp-remote ${server.url || '<url>'}) or keep it in Claude Code / Cursor.`,
          }),
        );
      } else {
        warnings.push(
          issue('CNV002', 'warning', `"${server.name}" uses the ${server.transport} transport, which ${client.label} does not support; it was left out.`, {
            server: server.name,
          }),
        );
      }
      continue;
    }

    const entry = {};
    const ctx = { inputs };

    if (clientId !== 'claude-desktop' && clientId !== 'cursor') {
      entry.type = server.transport;
    }

    if (server.transport === 'stdio') {
      if (typeof server.command === 'string') {
        const enc = encodeForClient(server.command, clientId, ctx);
        entry.command = enc.text;
        warnings.push(...enc.warnings.filter((w) => !warnings.some((e) => e.code === w.code)));
      }
      if (Array.isArray(server.args)) {
        entry.args = server.args.map((arg) => {
          const enc = encodeForClient(arg, clientId, ctx);
          return enc.text;
        });
      }
      if (isObject(server.env) && Object.keys(server.env).length) {
        entry.env = {};
        for (const [k, v] of Object.entries(server.env)) {
          entry.env[k] = encodeForClient(v, clientId, ctx).text;
        }
      }
      if (clientId === 'vscode' && server.extras && server.extras.cwd) entry.cwd = server.extras.cwd;
    } else {
      if (typeof server.url === 'string') entry.url = encodeForClient(server.url, clientId, ctx).text;
      if (isObject(server.headers) && Object.keys(server.headers).length) {
        entry.headers = {};
        for (const [k, v] of Object.entries(server.headers)) {
          entry.headers[k] = encodeForClient(v, clientId, ctx).text;
        }
      }
    }

    if (server.extras) {
      for (const [k, v] of Object.entries(server.extras)) {
        if (entry[k] === undefined && UNIVERSAL_EXTRAS.has(k)) entry[k] = v;
      }
    }
    out[server.name] = entry;
  }

  let doc;
  if (clientId === 'vscode') {
    doc = { servers: out };
    if (inputs.size) doc.inputs = [...inputs.values()];
  } else {
    doc = { [client.topology]: out };
  }
  return { doc, warnings };
}

/** Convert `servers` into Codex TOML. */
function writeCodex(servers) {
  const warnings = [];
  const out = {};
  for (const server of Object.values(servers)) {
    if (server.transport === 'sse') {
      warnings.push(issue('CNV002', 'warning', `"${server.name}" uses SSE; Codex expects streamable HTTP (url) or stdio, so it was left out.`, { server: server.name }));
      continue;
    }
    const entry = {};
    if (server.transport === 'stdio') {
      if (typeof server.command === 'string') entry.command = server.command.replace(/\$\{([A-Za-z0-9_]+)\}/g, '${$1}');
      if (Array.isArray(server.args)) entry.args = server.args.slice();
      const env = {};
      const envVars = new Set(server.envVars || []);
      for (const [k, v] of Object.entries(server.env || {})) {
        const placeholders = collectPlaceholders(v);
        if (placeholders.length === 1 && placeholders[0].raw === v && placeholders[0].defaultValue === undefined) {
          envVars.add(placeholders[0].name);
        } else if (placeholders.length > 0) {
          warnings.push(
            issue('CNV010', 'warning', `"${server.name}" env ${k} mixes text and variables; Codex env_vars only passes whole variables, so the literal value was kept.`, { server: server.name }),
          );
          env[k] = v;
        } else {
          env[k] = v;
        }
      }
      if (Object.keys(env).length) entry.env = env;
      if (envVars.size) entry.env_vars = [...envVars].sort();
    } else {
      if (typeof server.url === 'string') entry.url = server.url;
      const inline = {};
      const envHeaders = {};
      for (const [k, v] of Object.entries(server.headers || {})) {
        const m = typeof v === 'string' ? v.match(/^Bearer\s+\$\{([A-Za-z0-9_]+)\}$/) : null;
        if (m) envHeaders[k] = m[1];
        else inline[k] = v;
      }
      if (Object.keys(inline).length) {
        entry.http_headers = inline;
        if (Object.values(inline).some((v) => typeof v === 'string' && /\S/.test(v) && !v.includes('${'))) {
          warnings.push(
            issue('CNV011', 'warning', `"${server.name}" has a literal HTTP header; Codex will store it in plain text in config.toml.`, { server: server.name }),
          );
        }
      }
      if (Object.keys(envHeaders).length) entry.env_http_headers = envHeaders;
    }
    if (server.extras) {
      for (const [k, v] of Object.entries(server.extras)) {
        if (entry[k] === undefined && UNIVERSAL_EXTRAS.has(k)) entry[k] = v;
      }
    }
    out[server.name] = entry;
  }
  const text = stringifyToml({ mcp_servers: out });
  return { text: `${text}\n`, warnings };
}

/**
 * Serialize the canonical model for a target client.
 * @returns {{ content: string, format: 'json'|'toml', warnings: Array }}
 */
export function writeConfig(clientId, servers) {
  const client = CLIENTS[clientId];
  if (!client) throw new Error(`Unknown client: ${clientId}`);
  if (clientId === 'codex') {
    const { text, warnings } = writeCodex(servers);
    return { content: text, format: 'toml', warnings };
  }
  const { doc, warnings } = writeJson(clientId, servers);
  return { content: `${JSON.stringify(doc, null, 2)}\n`, format: 'json', warnings };
}

/** Parse text for a given client format. */
export function parseConfigText(clientId, text) {
  const client = CLIENTS[clientId];
  if (!client) throw new Error(`Unknown client: ${clientId}`);
  if (client.format === 'toml') {
    const parsed = parseToml(text);
    if (!parsed.ok) return { ok: false, error: parsed.error, servers: {}, issues: [] };
    const { servers, issues } = readCodex(parsed.value);
    return { ok: true, error: null, servers, issues, doc: parsed.value };
  }
  return { ok: true, error: null, servers: {}, issues: [], doc: null };
}
