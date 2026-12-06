# MCPDoctor

**Convert MCP configuration between five clients, and find what will break before the client does.**

Claude Desktop, Claude Code, Cursor, VS Code (Copilot) and OpenAI Codex each read a different file, in a different shape. The same MCP server has to be written five ways:

| | file | top-level key | remote servers | variables |
| --- | --- | --- | --- | --- |
| Claude Desktop | `claude_desktop_config.json` | `mcpServers` | no | none |
| Claude Code | `.mcp.json` | `mcpServers` | `type: http` | `${VAR}` |
| Cursor | `.cursor/mcp.json` | `mcpServers` | `url` | `${env:VAR}` |
| VS Code | `.vscode/mcp.json` | `servers` | `type: http` | `${input:name}` + `inputs` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.*]` | `url` | `env_vars` |

MCPDoctor reads any of them and writes any of them, then tells you what is wrong with the result — in the terminal, in a report, or in your browser.

```
npx github:Change03/mcpdoctor convert .cursor/mcp.json --to vscode -o .vscode/mcp.json
npx github:Change03/mcpdoctor doctor .mcp.json
```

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

### `doctor` — the checks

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

## Install

```bash
git clone https://github.com/Change03/mcpdoctor && cd mcpdoctor
node bin/mcpdoctor.js doctor .mcp.json

# or without cloning
npx github:Change03/mcpdoctor doctor .mcp.json
```

Node 18 or newer. No dependencies, no build step.

## Web tool

<https://change03.github.io/mcpdoctor/> — the same converter and doctor in one page. It is a static site with no backend: your config is parsed in the tab, and the page makes no request with it. Useful for a config you would rather not paste into a website.

## MCPDoctor Pro — $19

Pro is sold as a separate bundle and its source is not in this repository. It adds:

* **`fix`** — rewrites the file: comments and trailing commas out, literal tokens replaced with `${VAR}`, a config that finally parses in the strict clients. It keeps a `.bak`, and writes a `.env.example` with **names only, never values**. `--write` to apply, otherwise it is a dry run.
* **`probe`** — resolves each `command` on `PATH`, then starts it and speaks MCP: `initialize`, `tools/list`, and back with the server name, protocol version and tool count — or the exact reason it failed (missing binary, timeout, exit code, 401). Remote servers get a real `initialize` POST.
* **`report`** — a self-contained HTML audit plus Markdown, with the score, every finding and its fix, and the probe table. Attach it to a PR or send it to whoever owns the config.
* **20 server recipes** — filesystem, git, github, postgres, playwright, slack, notion, stripe and the rest, each with the exact command, the env names, a risk level and a checklist. `mcpdoctor recipes postgres --client cursor` prints the config.
* **5 client templates** — `mcpdoctor init cursor` writes a working `.cursor/mcp.json`.
* **Team checklist** — the review questions to ask before an MCP server reaches a shared repository.

<https://hwmich5.gumroad.com/l/mcpdoctor>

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
