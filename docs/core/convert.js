/**
 * Conversion pipeline: text + source client → canonical model → target client.
 * Zero dependencies, browser-safe.
 */

import { CLIENTS, CLIENT_IDS, detectClient, writeConfig } from './formats.js';
import { loadConfig } from './config.js';

export { CLIENT_IDS, CLIENTS };

/**
 * @returns {{ ok: boolean, content?: string, format?: string, warnings: Array,
 *             servers?: object, source?: string, error?: object }}
 */
export function convert(text, from, to) {
  if (!CLIENTS[from]) return { ok: false, warnings: [], error: { message: `Unknown source client "${from}". Known: ${CLIENT_IDS.join(', ')}` } };
  if (!CLIENTS[to]) return { ok: false, warnings: [], error: { message: `Unknown target client "${to}". Known: ${CLIENT_IDS.join(', ')}` } };

  const loaded = loadConfig(from, text);
  if (!loaded.ok) {
    return {
      ok: false,
      warnings: [],
      error: {
        message: `${CLIENTS[from].format.toUpperCase()} parse error${loaded.error.line ? ` at line ${loaded.error.line}` : ''}: ${loaded.error.message}`,
        line: loaded.error.line,
        column: loaded.error.column,
      },
      servers: {},
    };
  }

  const warnings = [...loaded.issues];
  if (loaded.comments.length) {
    warnings.push({ code: 'CNV020', severity: 'info', message: `${loaded.comments.length} comment(s) in the source were not carried over.` });
  }
  if (loaded.trailingCommas.length) {
    warnings.push({ code: 'CNV021', severity: 'info', message: `${loaded.trailingCommas.length} trailing comma(s) were normalised away.` });
  }

  const result = writeConfig(to, loaded.servers);
  return {
    ok: true,
    content: result.content,
    format: result.format,
    warnings: [...warnings, ...result.warnings],
    servers: loaded.servers,
    source: from,
    target: to,
  };
}

/** Identify the source client from content, with a filename hint. */
export function identify(text, fileName = '') {
  return detectClient(text, fileName);
}

/** The file a target client expects, for the CLI's "write this to" line. */
export function targetPath(clientId, scope = 'project') {
  const client = CLIENTS[clientId];
  if (!client) return '';
  if (typeof client.path === 'string') return client.path;
  if (scope && client.path && client.path[scope]) return client.path[scope];
  return Object.values(client.path || {})[0] || '';
}
