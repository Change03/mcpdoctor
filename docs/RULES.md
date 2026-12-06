# Finding codes

Every finding has a stable code. Grep for it; the codes do not change between releases.

Severity: **error** blocks the client or leaks a credential, **warning** will bite you later, **note** is a judgement call.

## Syntax — `SYN`

| code | severity | meaning |
| --- | --- | --- |
| `SYN001` | error | The file does not parse. The message carries the line and column. |
| `SYN002` | warning | The file contains `//` or `/* */` comments. VS Code and Cursor accept them; Claude Desktop and Codex reject the whole file. |
| `SYN003` | warning | A trailing comma. Same split: accepted by VS Code/Cursor, fatal in strict JSON. |
| `SYN004` | warning | The config defines no servers. |

## Schema — `SCH`

| code | severity | meaning |
| --- | --- | --- |
| `SCH000` | error | No `mcpServers` / `servers` / `[mcp_servers.*]` container at all. |
| `SCH001` | error | A server entry is not an object. |
| `SCH002` | error | A stdio server has no `command`. |
| `SCH003` | error | `command` is not a string. |
| `SCH004` | error | `args` is not an array, or holds a non-string. |
| `SCH005` | error | `env` is not an object of strings. |
| `SCH006` | error | A `http`/`sse` server has no `url`. |
| `SCH007` | error | `url` is not an absolute URL. |
| `SCH008` | error | Unknown transport (anything but `stdio`, `http`, `sse`). |
| `SCH009` | warning | Both `command` and `url` are present; clients disagree on which wins. |
| `SCH010` | note | A key this client does not recognise. |
| `SCH011` | note | An empty string in `args`. |
| `SCH012` | warning | Two server names differ only by case. |
| `SCH013` | error | `command` contains spaces. MCP clients spawn the binary directly, without a shell, so `"command": "npx -y pkg"` fails with ENOENT. |
| `SCH016` | warning | An `env` key that is not a valid environment variable name. |

## Security — `SEC`

| code | severity | meaning |
| --- | --- | --- |
| `SEC001` | error | A literal credential: `sk-`, `sk-ant-`, `ghp_`/`github_pat_`, `xoxb-`, `AIza`, `AKIA`, `glpat-`, `sk_live_`/`rk_live_`, a JWT, a private key block, a `Bearer`/`Basic` literal, or a password inside a URL. The report masks it. |
| `SEC020` | warning | An approval-bypass flag in `args`: `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`, `--allow-all`, `--yolo`, `--no-sandbox`, `--trust-all-tools`. |
| `SEC022` | error | A remote endpoint on plain `http://` (localhost is exempt). |
| `SEC023` | warning | A filesystem server whose allowed root is `/`, a drive root, or your home directory. |
| `SEC024` | note | `npx`/`uvx`/`bunx` running a package with no version pin. |
| `SEC025` | error | `NODE_TLS_REJECT_UNAUTHORIZED=0` in the server's env. |
| `SEC001` (path `headers.*`) | error | The same detector applied to headers, which is where remote tokens usually end up. |

## Variables — `PLH`

| code | severity | meaning |
| --- | --- | --- |
| `PLH001` | warning | A `${VAR}` with no default that nothing defines. With `--json` on a machine where the variable is not exported, this is the most common “it worked yesterday” cause. |
| `PLH002` | note | Reserved for conflicting defaults across servers. |

## Portability — `PRT`

Only produced when you pass `--target`.

| code | severity | meaning |
| --- | --- | --- |
| `PRT001` | warning | The server's transport does not exist in the target client (a remote server going to Claude Desktop, SSE going to Codex). |
| `PRT002` | warning | The server relies on `${VAR}`, but the target client does not expand variables. |

## Conversion — `CNV`, `PLH01x`

Conversion warnings name the server they affect.

| code | severity | meaning |
| --- | --- | --- |
| `CNV001` | warning | A remote server was left out of a Claude Desktop file. |
| `CNV002` | warning | A server was left out because the target has no such transport. |
| `CNV010` | warning | A Codex `env` value mixes literal text and a variable; `env_vars` only passes whole variables. |
| `CNV011` | warning | A Codex `http_headers` value is a literal, stored in plain text in `config.toml`. |
| `CNV020` | note | Source comments were not carried over. |
| `CNV021` | note | Source trailing commas were normalised away. |
| `PLH010` | warning | Claude Desktop does not expand `${VAR}`; the value will be passed literally. |
| `PLH011` | warning | A VS Code `${input:...}` has no equivalent in Claude Code; it was turned into `${NAME}`. |
| `PLH012` | warning | Cursor has no `${VAR:-default}` syntax; the default was dropped. |

## Fix — `FIX`

| code | severity | meaning |
| --- | --- | --- |
| `FIX002` | warning | A single value held more than one secret; the whole value was replaced once. |

## Score

`100 − 12×errors − 4×warnings − 1×notes`, floored at 0. Grade: A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, F below. The score is a summary, not a goal — one `SEC001` matters more than five notes.
