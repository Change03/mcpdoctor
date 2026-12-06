/**
 * Load a config file of any supported client into the canonical model.
 * Zero dependencies, browser-safe.
 */

import { parseJsonc } from './jsonc.js';
import { parseToml } from './toml.js';
import { CLIENTS, readConfig, readCodex } from './formats.js';

export function loadConfig(clientId, text) {
  const client = CLIENTS[clientId];
  if (!client) throw new Error(`Unknown client: ${clientId}`);

  if (client.format === 'toml') {
    const parsed = parseToml(text);
    if (!parsed.ok) {
      return {
        ok: false,
        clientId,
        error: parsed.error,
        comments: [],
        trailingCommas: [],
        servers: {},
        issues: [],
        doc: null,
      };
    }
    const { servers, issues } = readCodex(parsed.value);
    return { ok: true, clientId, error: null, comments: [], trailingCommas: [], servers, issues, doc: parsed.value };
  }

  const parsed = parseJsonc(text);
  if (!parsed.ok) {
    return {
      ok: false,
      clientId,
      error: parsed.error,
      comments: parsed.comments,
      trailingCommas: parsed.trailingCommas,
      servers: {},
      issues: [],
      doc: null,
    };
  }
  const { servers, issues } = readConfig(clientId, parsed.value);
  return {
    ok: true,
    clientId,
    error: null,
    comments: parsed.comments,
    trailingCommas: parsed.trailingCommas,
    servers,
    issues,
    doc: parsed.value,
  };
}
