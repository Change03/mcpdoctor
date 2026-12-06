import {
  CLIENT_IDS,
  CLIENTS,
  convert,
  diagnose,
  loadConfig,
  identify,
} from './core/index.js';

const $ = (id) => document.getElementById(id);

const input = $('input');
const output = $('output');
const sourceSelect = $('source');
const targetSelect = $('target');
const sourcePath = $('source-path');
const targetPath = $('target-path');
const detected = $('detected');
const findingsList = $('findings');
const counts = $('counts');
const scoreEl = $('score');
const gradeEl = $('grade');
const ring = $('ring');
const convertWarnings = $('convert-warnings');

let fileName = '';

function fillSelect(select, withAuto) {
  select.innerHTML = '';
  if (withAuto) {
    const auto = document.createElement('option');
    auto.value = 'auto';
    auto.textContent = 'Auto-detect';
    select.append(auto);
  }
  for (const id of CLIENT_IDS) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = CLIENTS[id].label;
    select.append(option);
  }
}

fillSelect(sourceSelect, true);
fillSelect(targetSelect, false);
sourceSelect.value = 'auto';
targetSelect.value = 'vscode';

const PATHS = {
  'claude-desktop': 'claude_desktop_config.json',
  'claude-code': '.mcp.json',
  cursor: '.cursor/mcp.json',
  vscode: '.vscode/mcp.json',
  codex: 'config.toml',
};

function showPaths() {
  const src = sourceSelect.value === 'auto' ? '' : sourceSelect.value;
  sourcePath.textContent = src ? PATHS[src] : '';
  targetPath.textContent = PATHS[targetSelect.value] || '';
}

const esc = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function renderWarnings(items) {
  convertWarnings.innerHTML = '';
  for (const warning of items) {
    if (warning.severity === 'info') continue;
    const row = document.createElement('div');
    row.className = `cw ${warning.severity}`;
    row.innerHTML = `<strong>${esc(warning.code)}</strong> ${esc(warning.message)}${warning.hint ? `<br><span class="muted">→ ${esc(warning.hint)}</span>` : ''}`;
    convertWarnings.append(row);
  }
}

function renderFindings(result) {
  findingsList.innerHTML = '';
  const total = result.counts.error + result.counts.warning + result.counts.info;
  counts.textContent = total
    ? `${result.counts.error} error · ${result.counts.warning} warning · ${result.counts.info} note`
    : 'No problems found.';
  gradeEl.textContent = total ? (result.counts.error ? 'Fix the errors first.' : 'No blocking errors.') : 'Clean.';
  gradeEl.style.color = result.counts.error ? 'var(--bad)' : result.counts.warning ? 'var(--warn)' : 'var(--good)';

  scoreEl.textContent = String(result.score);
  const degrees = Math.round((result.score / 100) * 360);
  const tone = result.score >= 90 ? 'var(--good)' : result.score >= 60 ? 'var(--accent)' : 'var(--bad)';
  ring.style.background = `conic-gradient(${tone} ${degrees}deg, var(--line) ${degrees}deg)`;

  if (!result.findings.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'The file parses strictly, every server has the fields its transport needs, and no literal credential is in it.';
    findingsList.append(li);
    return;
  }

  for (const item of result.findings) {
    const li = document.createElement('li');
    li.className = `finding ${item.severity}`;
    const where = [item.server, item.path].filter(Boolean).join(' ');
    li.innerHTML = `
      <div class="head"><span class="code">${esc(item.code)}</span>${where ? `<span class="where">${esc(where)}</span>` : ''}</div>
      <p class="msg">${esc(item.message)}</p>
      ${item.hint ? `<p class="fix">→ ${esc(item.hint)}</p>` : ''}
    `;
    findingsList.append(li);
  }
}

function reset() {
  output.textContent = '';
  findingsList.innerHTML = '';
  counts.textContent = 'Paste a config above.';
  gradeEl.textContent = '';
  scoreEl.textContent = '—';
  ring.style.background = 'conic-gradient(var(--line) 0deg, var(--line) 0deg)';
  convertWarnings.innerHTML = '';
  detected.textContent = '';
}

function run() {
  const text = input.value;
  if (!text.trim()) {
    reset();
    return;
  }

  const guess = identify(text, fileName);
  let source = sourceSelect.value;
  if (source === 'auto') {
    source = guess.client || (guess.candidates.length ? guess.candidates[0] : 'claude-code');
  }

  if (sourceSelect.value === 'auto') {
    detected.textContent = guess.client
      ? `Detected: ${CLIENTS[guess.client].label}`
      : guess.candidates.length
        ? `Detected: mcpServers format — ${guess.candidates.map((id) => CLIENTS[id].short).join(' / ')}. Pick the exact one in "From" if the conversion looks off.`
        : 'Could not detect the format — pick the client in "From".';
  } else {
    detected.textContent = '';
  }

  const target = targetSelect.value;
  const result = convert(text, source, target);

  if (!result.ok) {
    output.textContent = '';
    convertWarnings.innerHTML = '';
    findingsList.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'error-box';
    box.textContent = result.error.message;
    findingsList.append(box);
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = `The ${CLIENTS[source].label} parser stopped here. One syntax error hides every later finding, so fix this line first.`;
    findingsList.append(empty);
    counts.textContent = 'Does not parse';
    gradeEl.textContent = 'Nothing else can be checked until it parses.';
    gradeEl.style.color = 'var(--bad)';
    scoreEl.textContent = '0';
    ring.style.background = 'conic-gradient(var(--bad) 0deg, var(--line) 0deg)';
    return;
  }

  output.textContent = result.content;
  renderWarnings(result.warnings);

  const loaded = loadConfig(source, text);
  const diagnosis = diagnose(loaded, { env: null, target });
  renderFindings(diagnosis);
}

let timer = null;
input.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(run, 120);
});
sourceSelect.addEventListener('change', () => {
  showPaths();
  run();
});
targetSelect.addEventListener('change', () => {
  showPaths();
  run();
});

$('copy').addEventListener('click', async (event) => {
  if (!output.textContent) return;
  try {
    await navigator.clipboard.writeText(output.textContent);
    const button = event.currentTarget;
    const label = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => {
      button.textContent = label;
    }, 1200);
  } catch {
    const range = document.createRange();
    range.selectNodeContents(output);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
});

$('download').addEventListener('click', () => {
  if (!output.textContent) return;
  const name = PATHS[targetSelect.value] || 'mcp.json';
  const blob = new Blob([output.textContent], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name.split('/').pop();
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
});

// A fake token, assembled at runtime so no scanner mistakes this page for a leak.
const DEMO_TOKEN = ['ghp', 'Demo0Example0Token0Not0Real0At0All0'].join('_');
const DEMO_DB = ['postgresql', '//app:pa55word@localhost:5432/app'].join(':');

const SAMPLE = `{
  // Cursor accepts comments and trailing commas. Claude Desktop does not.
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github@2025.4.8"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "${DEMO_TOKEN}",
      },
    },
    "postgres": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-postgres@0.6.2", "${DEMO_DB}"]
    },
    "linear": {
      "url": "https://mcp.linear.app/mcp",
      "headers": { "Authorization": "Bearer \${env:LINEAR_TOKEN}" }
    }
  },
}
`;

$('sample').addEventListener('click', () => {
  input.value = SAMPLE;
  fileName = 'mcp.json';
  sourceSelect.value = 'cursor';
  showPaths();
  run();
});

// Drag and drop a config file.
const drop = $('drop');
['dragenter', 'dragover'].forEach((type) =>
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.add('dragging');
  }),
);
['dragleave', 'drop'].forEach((type) =>
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.remove('dragging');
  }),
);
drop.addEventListener('drop', async (event) => {
  const file = event.dataTransfer.files && event.dataTransfer.files[0];
  if (!file) return;
  const text = await file.text();
  input.value = text;
  fileName = file.name;
  const guess = identify(text, file.name);
  sourceSelect.value = guess.client || 'auto';
  showPaths();
  run();
});

showPaths();
