/**
 * Environment-variable placeholders across MCP clients.
 *
 * Every client spells "read this from the environment" differently:
 *   Claude Desktop  nothing (values are literal)
 *   Claude Code     ${VAR} and ${VAR:-default} inside .mcp.json
 *   Cursor          ${env:VAR}
 *   VS Code         ${input:id} with an `inputs` array (promptString)
 *   Codex           env_vars = ["VAR"] passed through from the process
 *
 * Internally we keep one canonical spelling, `${VAR}` / `${VAR:-default}`.
 * Zero dependencies, browser-safe.
 */

const PLACEHOLDER_RE = /\$\{(env|input):([A-Za-z0-9_.-]+)\}|\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/** Extract every placeholder in a string, in order of appearance. */
export function extractPlaceholders(value) {
  const out = [];
  if (typeof value !== 'string') return out;
  let m;
  PLACEHOLDER_RE.lastIndex = 0;
  while ((m = PLACEHOLDER_RE.exec(value)) !== null) {
    if (m[1]) {
      out.push({
        raw: m[0],
        kind: m[1] === 'env' ? 'envvar' : 'input',
        name: m[2],
        defaultValue: undefined,
      });
    } else {
      out.push({
        raw: m[0],
        kind: m[4] !== undefined ? 'default' : 'var',
        name: m[3],
        defaultValue: m[4],
      });
    }
  }
  return out;
}

/**
 * Recursively collect placeholders from any JSON-ish value.
 * Returns `[{ name, kind, path }]` with a dotted path for reporting.
 */
export function collectPlaceholders(value, path = '') {
  const found = [];
  if (typeof value === 'string') {
    for (const p of extractPlaceholders(value)) {
      found.push({ raw: p.raw, name: p.name, kind: p.kind, defaultValue: p.defaultValue, path });
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      found.push(...collectPlaceholders(item, `${path}[${index}]`));
    });
  } else if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      found.push(...collectPlaceholders(val, path ? `${path}.${key}` : key));
    }
  }
  return found;
}

/** Rewrite whatever spelling a client used into the canonical `${VAR}` form. */
export function toCanonical(value) {
  if (typeof value !== 'string') return value;
  return value.replace(PLACEHOLDER_RE, (_all, prefixedKind, prefixedName, name, def) => {
    if (prefixedKind) {
      const canonical = prefixedName.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      return `\${${canonical}}`;
    }
    return def !== undefined ? `\${${name}:-${def}}` : `\${${name}}`;
  });
}

const SECRET_NAME_RE = /(TOKEN|SECRET|KEY|PASSWORD|PASSWD|CREDENTIAL|AUTH|PAT|PRIVATE|API)/i;

export function looksSecretName(name) {
  return SECRET_NAME_RE.test(String(name));
}

/** VS Code input id for a canonical variable name. */
export function toInputId(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

/**
 * Encode a canonical placeholder for a target client.
 *
 * @returns {{ text: string, warnings: Array<{code,severity,message,hint}> }}
 */
export function encodeForClient(value, client, ctx = {}) {
  const warnings = [];
  if (typeof value !== 'string') return { text: value, warnings };
  ctx.inputs = ctx.inputs || new Map();

  const text = value.replace(PLACEHOLDER_RE, (_all, prefixedKind, prefixedName, name, def) => {
    const varName = prefixedKind ? prefixedName : name;
    const hasDefault = def !== undefined;

    switch (client) {
      case 'claude-desktop':
        warnings.push({
          code: 'PLH010',
          severity: 'warning',
          message: `Claude Desktop does not expand \${${varName}} — it will be passed literally.`,
          hint: 'Put the real value in env, or keep this entry for a client that expands variables.',
        });
        return `\${${varName}}`;

      case 'claude-code':
        if (prefixedKind === 'input') {
          warnings.push({
            code: 'PLH011',
            severity: 'warning',
            message: `VS Code input "\${input:${varName}}" has no equivalent in Claude Code.`,
            hint: `Use \${${varName.toUpperCase()}} and export it in your shell.`,
          });
          return `\${${varName.toUpperCase()}}`;
        }
        return hasDefault ? `\${${varName}:-${def}}` : `\${${varName}}`;

      case 'cursor':
        if (hasDefault) {
          warnings.push({
            code: 'PLH012',
            severity: 'warning',
            message: `Cursor has no default syntax — the default of \${${varName}} is dropped.`,
            hint: 'Define the variable, or hardcode the non-secret fallback.',
          });
        }
        return `\${env:${varName}}`;

      case 'vscode': {
        const id = toInputId(varName);
        if (!ctx.inputs.has(id)) {
          ctx.inputs.set(id, {
            type: 'promptString',
            id,
            description: `${varName.replace(/_/g, ' ')}`,
            ...(looksSecretName(varName) ? { password: true } : {}),
            ...(hasDefault ? { default: def } : {}),
          });
        } else if (hasDefault && !ctx.inputs.get(id).default) {
          ctx.inputs.get(id).default = def;
        }
        return `\${input:${id}}`;
      }

      case 'codex':
        return `\${${varName}}`;

      default:
        return `\${${varName}}`;
    }
  });

  return { text, warnings };
}

/** Server-level variable names a file depends on (from env, headers, args, url). */
export function requiredVariables(server) {
  const names = new Set();
  const scan = (val) => {
    for (const p of collectPlaceholders(val)) {
      if (p.kind !== 'input' && p.defaultValue === undefined) names.add(p.name);
    }
  };
  scan(server.command);
  scan(server.args);
  scan(server.env);
  scan(server.url);
  scan(server.headers);
  return [...names].sort();
}
