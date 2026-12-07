# MCPDoctor

**One MCP server, five config files. Convert between them — and find out what will break before the client does.**

## The problem

You add a GitHub MCP server to Cursor. It works. Then:

- you copy the same server into Claude Desktop, the client starts, and the tool is simply not there — a remote server was never supported in that file;
- `${env:GITHUB_TOKEN}` means nothing to a client that expects `${VAR}`, and VS Code wants the token declared as an input prompt instead;
- someone left a comment in the file, so Claude Desktop's strict JSON parser and Codex's TOML parser both reject the whole thing, silently;
- the file you were about to commit still holds the real token you pasted while testing.

The same server, five dialects:

| | file | top-level key | remote servers | variables |
| --- | --- | --- | --- | --- |
| Claude Desktop | `claude_desktop_config.json` | `mcpServers` | no | none |
| Claude Code | `.mcp.json` | `mcpServers` | `type: http` | `${VAR}` |
| Cursor | `.cursor/mcp.json` | `mcpServers` | `url` | `${env:VAR}` |
| VS Code | `.vscode/mcp.json` | `servers` | `type: http` | `${input:name}` + `inputs` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.*]` | `url` | `env_vars` |

MCPDoctor reads any of them, writes any of them, and tells you what is wrong with the result — in the terminal, in the browser, or in a report you can attach to a pull request.

## Try it, free, in two minutes

```bash
npx github:Change03/mcpdoctor doctor .mcp.json
npx github:Change03/mcpdoctor convert .cursor/mcp.json --to vscode -o .vscode/mcp.json
```

Or in the browser, with nothing installed: <https://change03.github.io/mcpdoctor/>. It is a static page — your config is parsed in the tab and no request carries it anywhere.

## Free core (MIT)

### `convert` — five formats, both directions

```bash
mcpdoctor convert .cursor/mcp.json --to vscode -o .vscode/mcp.json
mcpdoctor convert - --from claude-desktop --to codex < ~/Library/Application\ Support/Claude/claude_desktop_config.json
mcpdoctor convert .mcp.json --to claude-desktop        # prints the file, warnings on stderr
```

It translates what actually differs, instead of copying keys:

* **Variables.** `${GITHUB_TOKEN}` (Claude Code) becomes `${env:GITHUB_TOKEN}` for Cursor, a `promptString` input for VS Code, and an `env_vars` entry for Codex. Going the other way, VS Code inputs become `${VAR}` again.
* **Transports.** Claude Desktop only launches stdio servers, so a remote server is dropped with a warning that names it and suggests a stdio proxy. Codex has no SSE transport, so the same happens there.
* **Headers.** `Authorization: Bearer ${TOKEN}` becomes `env_http_headers = { Authorization = "TOKEN" }` in TOML, and comes back as a header on the way out.
* **Comments and trailing commas** in a JSONC file are accepted on read and gone on write, because two of the five clients reject them.
* **Unknown keys** are reported, not silently invented.

### `doctor` — what is wrong with the file

```
$ mcpdoctor doctor .cursor/mcp.json
MCPDoctor 1.0.0  .cursor/mcp.json
Cursor · 2 servers · score 76/100 (B)
1 error · 3 warnings · 0 notes

✖ SEC001  postgres args[2]
   Hardcoded Password in URL in "postgres".args[2] (post************32).
   → Anyone with this file has the credential. Move it to ${ENV_VAR} and rotate the token.
▲ SYN002
   1 comment in the file (first at line 2).
   → Claude Desktop and Codex parse strict JSON/TOML; comments make the whole file fail to load there.
```

| code | what it catches |
| --- | --- |
| `SYN001-004` | JSON/TOML syntax errors with a line number, comments, trailing commas, an empty server list |
| `SCH001-016` | missing `command`, missing `url`, `args` that is not an array, non-string env values, `npx -y pkg` jammed into `command`, both `command` and `url`, unknown transports, names differing only by case |
| `SEC001` | hardcoded `sk-`, `sk-ant-`, `ghp_`/`github_pat_`, `xoxb-`, `AIza`, `AKIA`, `glpat-`, Stripe keys, JWTs, private key blocks, `Bearer`/`Basic` literals, passwords in URLs |
| `SEC020` | `--dangerously-skip-permissions`, `--allow-all`, `--yolo`, `--no-sandbox` and friends in the args |
| `SEC022` | a remote endpoint on plain HTTP |
| `SEC023` | a filesystem server pointed at `/` or your home directory |
| `SEC024` | an unpinned `npx`/`uvx` package — code you did not review, updated without you |
| `SEC025` | `NODE_TLS_REJECT_UNAUTHORIZED=0` |
| `PLH001` | a `${VAR}` that nothing defines |
| `PRT001-002` | with `--target`, a server or variable that cannot work in the client you are about to copy it into |

Exit code is `1` when there is an error, so it drops straight into a pre-commit hook or CI:

```bash
mcpdoctor doctor .mcp.json --fail-on warning
mcpdoctor doctor .mcp.json --json | jq '.findings[] | select(.severity=="error")'
```

Everything runs offline. `doctor` never starts a server and never sends your config anywhere.

## MCPDoctor Pro — $19

Pro is sold as a separate bundle and its source is not in this repository. It adds:

### 1. The config that has been broken in three clients → `fix`

`fix` is a rewrite, not a warning. It removes the comments and trailing commas that make strict parsers reject the file, turns every literal token and password into a variable, and prints the plan first:

```
$ mcpdoctor fix .mcp.json
Fix plan — 2 change(s)
✔ Removed 1 comment(s) that strict JSON rejects.
✔ Removed 3 trailing comma(s).
• github env.GITHUB_PERSONAL_ACCESS_TOKEN  GitHub token → ${GITHUB_PERSONAL_ACCESS_TOKEN}
• postgres args[2]  Password in URL → ${DATABASE_URL}

Variables to set: GITHUB_PERSONAL_ACCESS_TOKEN, DATABASE_URL

Dry run. Add --write to update the file, or --out <path> to write a copy.
```

Add `--write` and it keeps a `.bak` (never overwriting an existing one), writes the file, re-parses it and re-runs the doctor on its own output. `--env-template .env.example` writes the list of variables to fill in — **names only, never values** — so the step between "the token is out of the file" and "the server can read it again" is one copy-paste, not a hunt through git history. It refuses to touch a file it cannot parse, and when it has moved a token out, it tells you to rotate it: the old value is still in the backup.

### 2. "The server just does not start" → `probe`

`doctor` reads the file; `probe` runs the thing. It resolves each `command` on `PATH`, starts it, and speaks MCP to it:

```
$ mcpdoctor probe .mcp.json
✔ fake (node) — fake-mcp 1.2.3
   initialize ok · 2 tools
```

You get the server name, protocol version and tool count, or the exact reason it failed: binary not found, timeout, non-zero exit code, HTTP 401. Remote servers get a real `initialize` POST. Nothing is installed, nothing is written, and each child is shut down (SIGTERM, then SIGKILL) as soon as its answer has been read. This is the check that separates "the JSON is valid" from "the server answers" — two different failures that look identical in the client.

### 3. A config that has to be reviewed, not just read → `report`

```bash
mcpdoctor report .mcp.json --probe --html audit.html --md audit.md
```

One self-contained HTML file plus the Markdown version: the score, every finding with its fix, and the probe table, in a file you can attach to the pull request or send to whoever owns the integration. No CSS to load, no assets to miss — the HTML opens on a machine with no network.

### 4. The next server you add → `recipes`, `init`, and the team checklist

```bash
mcpdoctor recipes postgres --client cursor    # a working config, pinned version, env names, risk level
mcpdoctor init cursor                        # a .cursor/mcp.json that already works
```

20 recipes — filesystem, git, github, postgres, sqlite, playwright, slack, notion, linear, sentry, stripe, supabase and the rest — each with the exact command, the environment variables it needs, a risk level and a short checklist, rendered for whichever of the five clients you ask for. Five `init` templates start a client from a file that parses. The team checklist is the set of questions to ask before an MCP server reaches a shared repository.

<https://hwmich5.gumroad.com/l/mcpdoctor>

## Free vs Pro

| | Free (MIT) | Pro — $19 |
| --- | --- | --- |
| `convert` — five clients, both directions | ✓ | ✓ |
| `doctor` — syntax, schema, secrets, placeholders, portability | ✓ | ✓ |
| Web tool — convert and diagnose in the tab, nothing uploaded | ✓ | ✓ |
| `--json` output and exit codes for CI | ✓ | ✓ |
| `fix` — rewrite the file, `${VAR}` extraction, `.bak`, `.env.example` | — | ✓ |
| `probe` — start each server, speak MCP, report what came back | — | ✓ |
| `report` — self-contained HTML and Markdown audit | — | ✓ |
| 20 server recipes · 5 client templates · team checklist | — | ✓ |
| Source code | in this repository | separate zip |

## Install

```bash
git clone https://github.com/Change03/mcpdoctor && cd mcpdoctor
node bin/mcpdoctor.js doctor .mcp.json

# or without cloning
npx github:Change03/mcpdoctor doctor .mcp.json
```

Node 18 or newer. No dependencies, no build step.

## What it does not do

* It does not install, upgrade or launch servers for you (Pro's `probe` starts one only to shake hands, then kills it).
* It cannot see variables you set in your shell; pass `MCPDOCTOR_ENV=A,B` or `--json` to separate "undefined" from "defined outside the file".
* Client formats drift. Each adapter is one entry in `src/core/formats.js`; if a client changes, that is the file to change — issues welcome.
* The secret detector is pattern-based. A token from a service nobody has written a pattern for is not caught.

## Tests

```bash
npm test
```

85 tests, no dependencies, no network: JSONC and TOML parsers, all 25 client conversions, each doctor rule, secret extraction, a real stdio handshake against a fixture server, HTTP probe against a local server, report rendering, and the CLI end to end.

## License

MIT. The Pro bundle is a separate, paid zip; the core in this repository is and stays MIT.
