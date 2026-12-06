/**
 * MCPDoctor command line.
 *
 * Free core: convert, doctor.
 * Pro (loaded lazily, so the free build simply does not have it): fix, probe,
 * report, recipes, init.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { stdin } from 'node:process';

import { CLIENTS, CLIENT_IDS, convert, identify } from './core/convert.js';
import { loadConfig } from './core/config.js';
import { diagnose, formatReport } from './core/doctor.js';
import { VERSION } from './version.js';

const HELP = `MCPDoctor ${VERSION} — convert and diagnose MCP client configuration

USAGE
  mcpdoctor convert <file|-> --to <client> [--from <client>] [-o <file>] [--json]
  mcpdoctor doctor  <file|-> [--client <client>] [--target <client>] [--json] [--strict]
  mcpdoctor fix     <file> [--write] [--out <file>] [--env-template <file>] [--json]   (Pro)
  mcpdoctor probe   <file|-> [--timeout <ms>] [--json]                            (Pro)
  mcpdoctor report  <file|-> [--html <file>] [--md <file>] [--json]               (Pro)
  mcpdoctor init    <client> [-o <file>] [--force]                                (Pro)
  mcpdoctor recipes [--json]                                                      (Pro)

CLIENTS
  claude-desktop  Claude Desktop   claude_desktop_config.json  {"mcpServers":{}}
  claude-code     Claude Code      .mcp.json                   {"mcpServers":{}}
  cursor          Cursor           .cursor/mcp.json            {"mcpServers":{}}
  vscode          VS Code          .vscode/mcp.json            {"servers":{}}
  codex           OpenAI Codex     ~/.codex/config.toml        [mcp_servers.*]

EXAMPLES
  mcpdoctor doctor .cursor/mcp.json
  mcpdoctor convert .cursor/mcp.json --to vscode -o .vscode/mcp.json
  mcpdoctor convert - --from claude-desktop --to codex < claude_desktop_config.json
  mcpdoctor doctor .mcp.json --json | jq '.findings[] | select(.severity=="error")'

Doctor exits 1 when it finds an error, so it works as a pre-commit or CI gate.
Set MCPDOCTOR_ENV=TOKEN_A,TOKEN_B to declare variables that are set outside the file.
`;

const BOOLEAN_FLAGS = new Set(['json', 'strict', 'write', 'force', 'help', 'version', 'no-color', 'quiet', 'keep-comments']);

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(key) && next !== undefined && !next.startsWith('--')) {
        args.flags[key] = next;
        i += 1;
      } else {
        args.flags[key] = true;
      }
    } else if (token === '-o') {
      args.flags.out = argv[++i];
    } else {
      args._.push(token);
    }
  }
  return args;
}

function readInput(file) {
  if (!file || file === '-') {
    if (stdin.isTTY) throw new Error('No input. Pass a file path or pipe the config on stdin.');
    return { text: readFileSync(0, 'utf8'), name: '' };
  }
  const path = resolve(file);
  if (!existsSync(path)) throw new Error(`File not found: ${file}`);
  return { text: readFileSync(path, 'utf8'), name: path };
}

function envSet() {
  const extra = String(process.env.MCPDOCTOR_ENV || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...Object.keys(process.env), ...extra]);
}

async function loadPro(moduleName) {
  try {
    return await import(`./pro/${moduleName}.js`);
  } catch (err) {
    if (String(err && err.message).includes('Cannot find module')) return null;
    throw err;
  }
}

function proMissing(command) {
  console.error(
    [
      `"${command}" is part of MCPDoctor Pro.`,
      '',
      'Pro adds: --fix (repair + secret extraction), --probe (binary and stdio handshake),',
      'HTML/Markdown audit reports, 20 server recipes, 5 client template packs and the team checklist.',
      '  https://hwmich5.gumroad.com/l/mcpdoctor',
      '',
      'The free core (convert, doctor) is MIT and stays free.',
    ].join('\n'),
  );
  return 1;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const command = args._[0];
  const color = process.stdout.isTTY && !args.flags['no-color'];

  if (args.flags.version || command === 'version') {
    process.stdout.write(`mcpdoctor ${VERSION}\n`);
    return 0;
  }
  if (!command || args.flags.help || command === 'help') {
    process.stdout.write(HELP);
    return 0;
  }

  switch (command) {
    case 'clients': {
      for (const id of CLIENT_IDS) {
        const c = CLIENTS[id];
        process.stdout.write(`${id.padEnd(16)} ${c.label.padEnd(20)} ${c.topology}\n`);
      }
      return 0;
    }

    case 'convert': {
      const input = readInput(args._[1]);
      const to = args.flags.to;
      if (!to || !CLIENTS[to]) throw new Error(`--to must be one of: ${CLIENT_IDS.join(', ')}`);
      let from = args.flags.from;
      if (!from) {
        const guess = identify(input.text, input.name);
        if (guess.client) from = guess.client;
        else if (guess.candidates.length === 1) from = guess.candidates[0];
        else if (guess.candidates.length > 1) {
          throw new Error(
            `This looks like ${guess.candidates.join(' or ')}. Pass --from to choose:\n  mcpdoctor convert ${args._[1] || '-'} --from ${guess.candidates[0]} --to ${to}`,
          );
        } else {
          throw new Error('Could not identify the source client. Pass --from.');
        }
      }
      if (!CLIENTS[from]) throw new Error(`Unknown --from client: ${from}`);

      const result = convert(input.text, from, to);
      if (!result.ok) {
        console.error(`✖ ${result.error.message}`);
        return 1;
      }
      if (args.flags.json) {
        process.stdout.write(`${JSON.stringify({ ok: true, from, to, content: result.content, format: result.format, warnings: result.warnings }, null, 2)}\n`);
        return 0;
      }
      if (args.flags.out) {
        writeFileSync(args.flags.out, result.content, 'utf8');
        process.stderr.write(`Wrote ${args.flags.out} (${CLIENTS[to].label})\n`);
      } else {
        process.stdout.write(result.content);
      }
      const notable = result.warnings.filter((w) => w.severity !== 'info');
      for (const warning of result.warnings) {
        const icon = warning.severity === 'error' ? '✖' : warning.severity === 'warning' ? '▲' : 'ℹ';
        process.stderr.write(`${icon} ${warning.code} ${warning.message}${warning.hint ? `\n   → ${warning.hint}` : ''}\n`);
      }
      if (notable.length === 0 && result.warnings.length === 0) {
        process.stderr.write(`✔ ${Object.keys(result.servers).length} server(s) converted ${from} → ${to}\n`);
      }
      return 0;
    }

    case 'doctor': {
      const input = readInput(args._[1]);
      let client = args.flags.client;
      if (!client) {
        const guess = identify(input.text, input.name);
        client = guess.client || guess.candidates[0];
      }
      if (!client || !CLIENTS[client]) throw new Error(`Could not determine the client. Pass --client (${CLIENT_IDS.join(', ')})`);

      const loaded = loadConfig(client, input.text);
      const result = diagnose(loaded, { env: envSet(), target: args.flags.target });

      if (args.flags.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              ok: result.counts.error === 0,
              client,
              score: result.score,
              grade: result.grade,
              counts: result.counts,
              findings: result.findings,
            },
            null,
            2,
          )}\n`,
        );
      } else {
        process.stdout.write(`${formatReport(result, { color, file: args._[1] || '(stdin)', version: VERSION })}\n`);
      }

      const failOn = args.flags['fail-on'] || (args.flags.strict ? 'warning' : 'error');
      if (failOn === 'none') return 0;
      if (failOn === 'warning') return result.counts.warning + result.counts.error > 0 ? 1 : 0;
      return result.counts.error > 0 ? 1 : 0;
    }

    case 'fix': {
      const mod = await loadPro('fix-cli');
      return mod ? mod.run(args, { readInput, loadConfig, diagnose }) : proMissing('fix');
    }

    case 'probe': {
      const mod = await loadPro('probe-cli');
      return mod ? mod.run(args, { readInput, loadConfig, diagnose }) : proMissing('probe');
    }

    case 'report': {
      const mod = await loadPro('report-cli');
      return mod ? mod.run(args, { readInput, loadConfig, diagnose }) : proMissing('report');
    }

    case 'recipes': {
      const mod = await loadPro('recipes-cli');
      return mod ? mod.run(args) : proMissing('recipes');
    }

    case 'init': {
      const mod = await loadPro('init-cli');
      return mod ? mod.run(args) : proMissing('init');
    }

    default:
      console.error(`Unknown command "${command}".\n`);
      process.stdout.write(HELP);
      return 64;
  }
}

export { parseArgs, HELP, basename };
