/**
 * Minimal TOML reader/writer, scoped to what MCP client configuration needs
 * (OpenAI Codex `config.toml`): tables, dotted keys, strings, numbers, booleans,
 * arrays and inline tables. It is deliberately strict enough to report real
 * syntax errors with line numbers, and it preserves nothing else.
 *
 * Zero dependencies, browser-safe.
 */

class TomlError extends Error {
  constructor(message, line) {
    super(message);
    this.line = line;
  }
}

function tokenize(text) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const n = text.length;

  const push = (type, value, startLine) => tokens.push({ type, value, line: startLine });

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '#') {
      while (i < n && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '[') {
      if (text[i + 1] === '[') {
        push('aot', '[[', line);
        i += 2;
        continue;
      }
      push('lbracket', '[', line);
      i += 1;
      continue;
    }
    if (ch === ']') {
      if (text[i + 1] === ']') {
        push('aotend', ']]', line);
        i += 2;
        continue;
      }
      push('rbracket', ']', line);
      i += 1;
      continue;
    }
    if (ch === '{') {
      push('lbrace', '{', line);
      i += 1;
      continue;
    }
    if (ch === '}') {
      push('rbrace', '}', line);
      i += 1;
      continue;
    }
    if (ch === ',') {
      push('comma', ',', line);
      i += 1;
      continue;
    }
    if (ch === '=') {
      push('equals', '=', line);
      i += 1;
      continue;
    }
    if (ch === '.' && !/[0-9]/.test(text[i + 1] || '')) {
      push('dot', '.', line);
      i += 1;
      continue;
    }
    if (ch === '"') {
      const startLine = line;
      let value = '';
      i += 1;
      while (i < n) {
        const c = text[i];
        if (c === '\\') {
          const esc = text[i + 1];
          const map = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' };
          if (esc === 'u') {
            const hex = text.slice(i + 2, i + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new TomlError('Invalid \\u escape in string', line);
            value += String.fromCharCode(parseInt(hex, 16));
            i += 6;
            continue;
          }
          if (esc in map) {
            value += map[esc];
            i += 2;
            continue;
          }
          throw new TomlError(`Invalid escape \\${esc} in string`, line);
        }
        if (c === '"') {
          i += 1;
          break;
        }
        if (c === '\n') throw new TomlError('Unterminated string', startLine);
        value += c;
        i += 1;
      }
      push('string', value, startLine);
      continue;
    }
    if (ch === "'") {
      const startLine = line;
      let value = '';
      i += 1;
      while (i < n && text[i] !== "'") {
        if (text[i] === '\n') throw new TomlError('Unterminated literal string', startLine);
        value += text[i];
        i += 1;
      }
      i += 1;
      push('string', value, startLine);
      continue;
    }

    // bare key or bare value
    const startLine = line;
    let raw = '';
    while (i < n && !/[\s=,\]\}[#]/.test(text[i]) && !(text[i] === '.' && !/[0-9]/.test(text[i + 1] || ''))) {
      raw += text[i];
      i += 1;
    }
    if (raw === '') throw new TomlError(`Unexpected character '${text[i]}'`, line);
    if (raw === 'true' || raw === 'false') push('bool', raw === 'true', startLine);
    else if (/^[+-]?\d+$/.test(raw)) push('integer', Number(raw), startLine);
    else if (/^[+-]?(\d+\.\d+|\d+[eE][+-]?\d+|\d+\.\d+[eE][+-]?\d+)$/.test(raw)) push('float', Number(raw), startLine);
    else push('bare', raw, startLine);
  }

  return tokens;
}

function createParser(text) {
  const tokens = tokenize(text);
  let pos = 0;
  const peek = (offset = 0) => tokens[pos + offset];
  const next = () => tokens[pos++];
  const expect = (type, what) => {
    const t = next();
    if (!t || t.type !== type) {
      throw new TomlError(`Expected ${what || type}${t ? `, found '${t.value}'` : ' at end of file'}`, t ? t.line : (tokens[tokens.length - 1]?.line || 1));
    }
    return t;
  };

  function parseKey() {
    const parts = [];
    for (;;) {
      const t = peek();
      if (!t) throw new TomlError('Unexpected end of file in key', 1);
      if (t.type === 'string' || t.type === 'bare' || t.type === 'integer' || t.type === 'float' || t.type === 'bool') {
        parts.push(String(next().value));
      } else {
        throw new TomlError(`Invalid key '${t.value}'`, t.line);
      }
      if (peek() && peek().type === 'dot') {
        next();
        continue;
      }
      break;
    }
    return parts;
  }

  function parseValue() {
    const t = peek();
    if (!t) throw new TomlError('Unexpected end of file in value', 1);
    if (t.type === 'string' || t.type === 'integer' || t.type === 'float' || t.type === 'bool') {
      next();
      return t.value;
    }
    if (t.type === 'bare') {
      next();
      // dates and other bare scalars are kept as strings
      return t.value;
    }
    if (t.type === 'lbracket') {
      next();
      const arr = [];
      for (;;) {
        const p = peek();
        if (!p) throw new TomlError('Unterminated array', t.line);
        if (p.type === 'rbracket') {
          next();
          return arr;
        }
        arr.push(parseValue());
        const sep = peek();
        if (sep && sep.type === 'comma') {
          next();
          continue;
        }
        if (sep && sep.type === 'rbracket') {
          next();
          return arr;
        }
        throw new TomlError(`Expected ',' or ']' in array${sep ? `, found '${sep.value}'` : ''}`, sep ? sep.line : t.line);
      }
    }
    if (t.type === 'lbrace') {
      next();
      const obj = {};
      for (;;) {
        const p = peek();
        if (!p) throw new TomlError('Unterminated inline table', t.line);
        if (p.type === 'rbrace') {
          next();
          return obj;
        }
        const key = parseKey();
        expect('equals', "'='");
        const value = parseValue();
        assign(obj, key, value, t.line);
        const sep = peek();
        if (sep && sep.type === 'comma') {
          next();
          const after = peek();
          if (after && after.type === 'rbrace') throw new TomlError('Trailing comma in inline table', after.line);
          continue;
        }
        if (sep && sep.type === 'rbrace') {
          next();
          return obj;
        }
        throw new TomlError(`Expected ',' or '}' in inline table${sep ? `, found '${sep.value}'` : ''}`, sep ? sep.line : t.line);
      }
    }
    throw new TomlError(`Expected a value, found '${t.value}'`, t.line);
  }

  function assign(root, keyPath, value, line) {
    let node = root;
    for (let i = 0; i < keyPath.length - 1; i++) {
      const key = keyPath[i];
      if (node[key] === undefined) node[key] = {};
      else if (typeof node[key] !== 'object' || node[key] === null || Array.isArray(node[key])) {
        throw new TomlError(`Key '${key}' is already defined as a non-table`, line);
      }
      node = node[key];
    }
    const last = keyPath[keyPath.length - 1];
    if (node[last] !== undefined && (typeof node[last] !== 'object' || node[last] === null)) {
      throw new TomlError(`Duplicate key '${keyPath.join('.')}'`, line);
    }
    node[last] = value;
  }

  const root = {};
  let current = root;

  while (pos < tokens.length) {
    const t = peek();
    if (t.type === 'lbracket' || t.type === 'aot') {
      const isAot = t.type === 'aot';
      next();
      const key = parseKey();
      if (isAot) expect('aotend', "']]'");
      else expect('rbracket', "']'");
      let node = root;
      for (let i = 0; i < key.length - 1; i++) {
        if (node[key[i]] === undefined) node[key[i]] = {};
        node = node[key[i]];
      }
      const last = key[key.length - 1];
      if (isAot) {
        if (!Array.isArray(node[last])) node[last] = [];
        const table = {};
        node[last].push(table);
        current = table;
      } else {
        if (node[last] === undefined) node[last] = {};
        if (typeof node[last] !== 'object' || Array.isArray(node[last])) throw new TomlError(`Table '${key.join('.')}' conflicts with a value`, t.line);
        current = node[last];
      }
      continue;
    }
    const key = parseKey();
    expect('equals', "'='");
    const value = parseValue();
    assign(current, key, value, t.line || 1);
  }

  return root;
}

/** Parse TOML text. Returns `{ ok, value, error }`. */
export function parseToml(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  try {
    return { ok: true, value: createParser(source), error: null };
  } catch (err) {
    return {
      ok: false,
      value: null,
      error: { message: err.message, line: err.line ?? null, column: null },
    };
  }
}

function tomlString(value) {
  return `"${String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/\r/g, '\\r')}"`;
}

function tomlValue(value) {
  if (typeof value === 'string') return tomlString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(', ')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}`);
    return entries.length ? `{ ${entries.join(', ')} }` : '{}';
  }
  return tomlString(value);
}

const BARE_KEY = /^[A-Za-z0-9_-]+$/;
function tomlKey(key) {
  return BARE_KEY.test(key) ? key : tomlString(key);
}

/**
 * Serialize a plain object to TOML using table headers. Nested plain objects
 * become `[a.b]`; arrays of plain objects become `[[a.b]]`.
 */
export function stringifyToml(value, prefix = []) {
  const scalars = [];
  const tables = [];
  for (const [key, val] of Object.entries(value)) {
    if (Array.isArray(val) && val.length && val.every((v) => v && typeof v === 'object' && !Array.isArray(v))) {
      tables.push({ key, kind: 'aot', value: val });
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      tables.push({ key, kind: 'table', value: val });
    } else {
      scalars.push(`${tomlKey(key)} = ${tomlValue(val)}`);
    }
  }
  const blocks = [];
  if (scalars.length) blocks.push(scalars.join('\n'));
  for (const entry of tables) {
    const path = [...prefix, entry.key];
    if (entry.kind === 'table') {
      const body = stringifyToml(entry.value, path);
      if (!body) continue;
      const childrenOnly = Object.values(entry.value).every((v) => v && typeof v === 'object' && !Array.isArray(v));
      blocks.push(childrenOnly ? body : `[${path.map(tomlKey).join('.')}]\n${body}`);
    } else {
      for (const item of entry.value) {
        const body = stringifyToml(item, path);
        blocks.push(`[[${path.map(tomlKey).join('.')}]]`);
        if (body) blocks.push(body);
      }
    }
  }
  return blocks.join('\n\n');
}
