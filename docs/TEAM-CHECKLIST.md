# Team checklist for MCP servers

Use this before an MCP server is added to a repository other people clone. It is deliberately short: nine questions, each one has bitten a real team.

## 1. Where does the credential live?

- [ ] The config file contains `${VAR}` or `env_vars`, never a token.
- [ ] The variable is exported by the developer's shell or a local `.env` that is git-ignored.
- [ ] `mcpdoctor doctor <file>` reports `0 errors`.

If a token has ever been committed, deleting the line is not enough — rotate it. Git keeps history, and forks keep copies.

## 2. Who can this server reach?

- [ ] The filesystem server lists specific directories, not `/`, not `~`, not a drive root.
- [ ] A database server uses a read-only role, ideally against a replica.
- [ ] A browser server uses a dedicated profile with no logged-in sessions.
- [ ] A SaaS server (Slack, Notion, Linear, Stripe) uses a scoped token: one workspace, one project, read-only where possible.

## 3. Which version runs?

- [ ] Every `npx`/`uvx` package is pinned (`@1.2.3`), not floating on `latest`.
- [ ] The pinned version is reviewed, or at least from a publisher you recognise.
- [ ] `mcpdoctor probe` shows the server answering with the name and version you expect.

## 4. What can the model do without asking?

- [ ] No `--dangerously-skip-permissions`, `--allow-all`, `--yolo`, `--no-sandbox`.
- [ ] Write tools (commit, create issue, post message, run SQL) are approved per call, not blanket-approved.
- [ ] The client's auto-approve list is empty, or limited to read-only tools.

## 5. Is the transport encrypted?

- [ ] Remote servers use `https://`, no plain `http://` outside localhost.
- [ ] Header tokens are variables, not literals.
- [ ] `NODE_TLS_REJECT_UNAUTHORIZED=0` appears nowhere.

## 6. Does it work on a fresh clone?

- [ ] `mcpdoctor doctor .mcp.json --target <your client>` shows no `PRT` findings.
- [ ] No absolute path belongs to one laptop (`/Users/alice/...`, `C:\Users\...`).
- [ ] The setup section of the README lists the variables and how to set them.

## 7. Is it the same on every client the team uses?

- [ ] The config is generated or converted, not hand-maintained in five places.
- [ ] `mcpdoctor convert` was used, and its warnings were read (dropped remote servers, dropped defaults).

## 8. What leaves the machine?

- [ ] Tool results go to the model provider. Anything the server can read is potentially in a prompt.
- [ ] `.env`, `id_rsa`, customer data and production dumps are outside every server root.
- [ ] The team knows which servers are remote (Notion, Linear, Sentry, Stripe) versus local.

## 9. What happens when it breaks?

- [ ] `mcpdoctor probe` is the first command in the troubleshooting section.
- [ ] Someone owns the config; it is reviewed like code.
- [ ] A rollback is one commit away.

---

`mcpdoctor report <file> --probe --md audit.md` produces this evidence in one file you can attach to the PR.
