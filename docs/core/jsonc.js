/**
 * JSON / JSONC reader and writer.
 *
 * MCP client configs exist in both dialects: Claude Desktop and Codex are strict,
 * while VS Code (`mcp.json`) and Cursor accept comments and trailing commas.
 * We parse leniently, but remember exactly where the lenient syntax was so that
 * `doctor` can warn and `fix` can produce a strict file.
 *
 * Zero dependencies, browser-safe.
 */

/** Compute a 1-based line/column pair for a character offset. */
export function lineCol(text, index) {
  let line = 1;
  let column = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

/**
 * Walk the text and produce a version with comments blanked out and trailing
 * commas removed, keeping every other character at its original offset.
 */
export function stripJsonc(text) {
  const comments = [];
  const trailingCommas = [];
  let out = '';
  let i = 0;
  const n = text.length;

  const blank = (s) => s.replace(/[^\n]/g, ' ');

  while (i < n) {
    const ch = text[i];

    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < n) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      out += text.slice(start, i);
      continue;
    }

    if (ch === '/' && text[i + 1] === '/') {
      const start = i;
      while (i < n && text[i] !== '\n') i += 1;
      const body = text.slice(start, i);
      const pos = lineCol(text, start);
      comments.push({ kind: 'line', line: pos.line, column: pos.column, text: body.trim() });
      out += blank(body);
      continue;
    }

    if (ch === '/' && text[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i = Math.min(n, i + 2);
      const body = text.slice(start, i);
      const pos = lineCol(text, start);
      comments.push({ kind: 'block', line: pos.line, column: pos.column, text: body.trim() });
      out += blank(body);
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      let onlyTrivia = true;
      while (j < n) {
        const c = text[j];
        if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
          j += 1;
          continue;
        }
        if (c === '/' && text[j + 1] === '/') {
          while (j < n && text[j] !== '\n') j += 1;
          continue;
        }
        if (c === '/' && text[j + 1] === '*') {
          j += 2;
          while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j += 1;
          j = Math.min(n, j + 2);
          continue;
        }
        if (text[j] === '}' || text[j] === ']') break;
        onlyTrivia = false;
        break;
      }
      if (onlyTrivia && j < n && (text[j] === '}' || text[j] === ']')) {
        const pos = lineCol(text, i);
        trailingCommas.push({ line: pos.line, column: pos.column });
        out += ' ';
        i += 1;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return { clean: out, comments, trailingCommas };
}

export function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parse JSONC text. Returns `{ ok, value, error, comments, trailingCommas }`. */
export function parseJsonc(text) {
  const source = stripBom(String(text ?? ''));
  const { clean, comments, trailingCommas } = stripJsonc(source);
  try {
    const value = JSON.parse(clean);
    return { ok: true, value, error: null, comments, trailingCommas, source };
  } catch (err) {
    const message = String(err && err.message ? err.message : err);
    let index = null;
    const posMatch = message.match(/position (\d+)/);
    const lineMatch = message.match(/line (\d+) column (\d+)/);
    let error;
    if (lineMatch) {
      error = { message, line: Number(lineMatch[1]), column: Number(lineMatch[2]) };
    } else if (posMatch) {
      index = Number(posMatch[1]);
      const pos = lineCol(clean, index);
      error = { message, line: pos.line, column: pos.column };
    } else {
      error = { message, line: null, column: null };
    }
    return { ok: false, value: null, error, comments, trailingCommas, source };
  }
}

/** Strict JSON serialization: 2-space indent, trailing newline. */
export function stringifyJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Replace the string contents at `[start, end)` offsets. Used by `fix` to
 * rewrite a single secret without reformatting the rest of the file.
 */
export function replaceRange(text, start, end, replacement) {
  return text.slice(0, start) + replacement + text.slice(end);
}
