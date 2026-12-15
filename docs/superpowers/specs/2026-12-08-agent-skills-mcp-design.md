# Agent skills, MCP servers, write access, ego-browser

Date: 2026-12-08, revised 2026-12-09. Status: approved scope, TinyFish and a new engine left out.

## Goal

Tarry's engines can today only read files and use Tarry's own tools. This change lets them:

1. use skills and MCP servers registered in Tarry's own registry,
2. let the user see everything available in Settings, and install more by asking Tarry in chat,
3. list MCP servers with `/mcp` and pick skills from a `/` autocomplete in chat,
4. write files inside the folders the user allowed,
5. drive the user's ego lite browser when it is installed.

Isolation stays: Tarry never loads the user's personal `~/.claude` or `~/.codex` settings. Only what Tarry's registry hands an engine reaches it. Checked on 2026-12-09 with Agent SDK 0.3.337: with `settingSources: []` a run lists no user MCP servers; with `['user']` it lists all 14 in `~/.claude.json`, along with the user's hooks and plugins. That is why Tarry keeps its own registry instead of loading user settings.

**Out of scope for now:** TinyFish web search (engines keep their built-in search) and a new engine (Pi or OpenCode).

## Phases

- **Phase 1 (PR 1):** registry for skills and MCP servers, install by chat, PC Settings page, write access, ego-browser auto-enable.
- **Phase 2 (PR 2):** chat commands: `/` autocomplete on PC and mobile, `/mcp`, `/<skill>` invocation, read-only list in mobile Settings.

## 1. Registry

**Owner.** The runtime owns the registry in a new module `apps/runtime/src/catalog/`. PC Settings and the chat install tools both go through it, so there is one place that validates, stores and reports.

**Storage.**
- `~/.tarry/agent/skills/<name>/` holds installed skill folders (each with a `SKILL.md` whose frontmatter has `name` and `description`, the Agent Skills format Claude Code and Codex both read).
- `~/.tarry/agent/registry.json` holds, per skill, `enabled`, `source` (`local`, `github`, `claude-code`, `ego`) and where it came from; per MCP server, `enabled`, `type` (`stdio`, `http`, `sse`), `command`/`args`/`env` or `url`/`headers`, and `source`. The file is mode 0600 because MCP `env` and `headers` can hold tokens.

**Names.** Lowercase letters, digits and dashes, up to 64 characters. A skill's name comes from its frontmatter. `tarry` is reserved for Tarry's own MCP server. Installing a name that exists fails unless the caller asks to replace it.

**Found elsewhere.** The runtime also lists what the user already has outside Tarry, to import with one click: skill folders in `~/.claude/skills`, `~/.agents/skills` and `~/.codex/skills`, and user-scope `mcpServers` in `~/.claude.json` (project-scoped entries and servers that need an interactive OAuth login are left out). Importing copies the skill folder or the server entry into Tarry's registry, so later edits outside Tarry do not change it.

**Effect on runs.** Changes apply from the next run, with no restart. Before each run the runtime builds `~/.tarry/runtime/active-skills/skills/` with one symlink per enabled skill, and reads the enabled MCP servers.

**Per engine.**
- Claude Code: `plugins: [{ type: 'local', path: <active-skills> }]`, `skills: 'all'`; enabled MCP servers are merged into `mcpServers` next to `tarry`, and `mcp__<name>` joins `allowedTools`. `settingSources` stays `[]`.
- Codex: active skills are linked into the skill folder under Tarry's isolated `CODEX_HOME`; MCP servers go in as `-c mcp_servers.<name>.*` args like `tarry` today. Implementation must check, with test runs on `codex exec` 0.167, which skill folder it reads and how it takes http headers. A server Codex cannot take is skipped for Codex and marked so in Settings.
- Ollama: no native skills or outside MCP. The system prompt lists enabled skill names and descriptions, and `/<skill>` puts the skill body in the prompt (§5).

**Control API (PC ↔ runtime).** New commands on the runtime's local control endpoint (`apps/runtime/src/http/server.ts`): `catalog_get`, `skill_install`, `skill_remove`, `mcp_add`, `mcp_remove`, `catalog_set_enabled`, `catalog_import`. `catalog_get` returns installed items, found-elsewhere items and built-in tools, never `env` or `headers` values.

**PC Settings → Skills & MCP.** Four groups:
- Built in: Tarry's own tools, read only.
- Skills: name, description, source, toggle, Remove, and "Add skill folder…" (folder picker, then `skill_install`). ego-browser shows here marked "auto (ego lite)".
- MCP servers: name, type, toggle, Remove, and "Add server…" (name, type, command or URL, env or headers).
- Found on this computer: items from Claude Code and other agents, each with Import.

The page says skills can make the engine run scripts, and that anything turned on can also be used when Tarry is asked from the phone.

## 2. Installing by asking Tarry

**Tools.** New Tarry tools, served to every engine through the existing MCP gateway (Ollama in-process):
- `list_capabilities`: installed skills and MCP servers, found-elsewhere items. No `env` or `headers` values.
- `install_skill { source, replace? }`: `source` is a local folder or a GitHub URL (`github.com/<owner>/<repo>` with an optional `/tree/<ref>/<path>`). GitHub sources download as a tarball from `codeload.github.com` through the runtime's guarded `safeFetch` (download capped at 20 MB) and unpack with the system `tar` into a temp folder. If the source holds several skills, the tool returns their names and paths and installs nothing, so the engine can ask which one.
- `add_mcp_server { name, type, command?, args?, env?, url?, headers?, import_from_claude_code? }`.
- `remove_skill { name }`, `remove_mcp_server { name }`.

To find a skill by name, Claude Code and Codex can use their built-in web search first and then call `install_skill` with the URL. Ollama has no web search, so there the user gives the URL.

**Approval.** Every install, add and remove first shows Tarry's existing approval card (`confirm_action`), on whichever device the request came from. The card names what will change: the skill's name, description and source, or the server's command or URL. A skill card warns that skills can make the engine run scripts. Rejected or timed out → the tool returns that the user declined, and nothing changes.

## 3. Write access

**Setting.** `engines.allowWrites` (default `true`), a toggle in Settings → Engines, sent in `buildConfig` and in `reload_config` (today `reloadConfig()` in `apps/pc/src/data/live/runtime.ts` only sends `workspaces`; it is widened to send `engines.allowWrites` too). Writes stay inside the run's working folder: the private assistant folder, or a folder the user added to the workspace list.

**Claude Code.** When on: `allowedTools` adds `Write`, `Edit`; `permissionMode: 'acceptEdits'`, which auto-approves edits inside `cwd` only. Edits outside `cwd` still need approval and Tarry has no approval handler for them, so they are denied. Bash runs in Claude Code's OS sandbox: `sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false }`. When off: today's read-only list.

**Codex.** On → `workspace-write` (today's default). Off → `read-only`.

## 4. ego-browser auto-enable

**Detection** at runtime start and on `catalog_get`: the `ego-browser` command resolves (PATH plus `~/.local/bin`) and ego's skill folder `~/.local/share/ego/ego-skills/SKILL.md` exists.

**Effect.** The ego skill joins the registry as `ego-browser` with source `ego`, linked (not copied) to ego's own folder so ego's updates flow through. It can be switched off like any other skill. `~/.local/bin` is added to engine PATH.

**Not installed.** Tarry never suggests ego lite for plain search or page reading (the engines' built-in search covers those). It is suggested only on PC, and only when a task needs a real browser (a logged-in site, clicks, forms) and the engine reports it could not do it.

**Sandbox.** `ego-browser` talks to the running browser, which a command sandbox can block. Claude Code: `sandbox.excludedCommands: ['ego-browser *']`. Codex: implementation must check whether `workspace-write` blocks it and, if so, document the limit rather than open the sandbox wider.

## 5. Chat commands (Phase 2)

**Catalog on the device row.** Clients already read the core device row (`memory_status`). A migration adds `devices.agent_catalog jsonb` and adds it to the column `grant update` list. The runtime writes it at start and after every registry change: `{ v: 1, commands: [{ name, description }], skills: [{ name, description, enabled }], mcp: [{ name, type, enabled }] }`. Descriptions are clipped to 200 characters. It never holds commands, URLs, `env` or `headers`. Skill and server names and descriptions are therefore stored in Tarry's backend.

**`/` autocomplete (PC and mobile).** When the composer text starts with `/` and has no space yet, a list opens above the composer: `/mcp` first, then enabled skills, filtered by the typed prefix (name matches first, then description matches). PC: ↑/↓, Enter or Tab picks, Esc closes. Mobile: tap picks. Picking inserts `/<name> `. The list comes from the cached `agent_catalog`, so it shows even while the PC is asleep. Off in 메모장, where the agent never answers.

**`/mcp`.** Sent as a normal chat message. When the text is exactly `/mcp`, the runtime answers without calling an engine: each MCP server, Tarry's own included, with on/off, type, and a live check run in parallel with a 5-second limit each ("connected, 12 tools" / "failed: <reason>" / "off"). The reply is stored like an agent message. This pair is left out of the history sent to engines.

**`/<skill> <text>`.** The runtime rewrites the prompt it sends to the engine into an explicit instruction to use that skill for the text, naming the skill as that engine lists it. Ollama gets the skill's `SKILL.md` body in the prompt. The stored user message keeps what the user typed. An unknown or disabled name is sent as typed.

**Mobile Settings.** A read-only "Skills & MCP" list from `agent_catalog`, with a note that installing and switching happen on the PC or by asking Tarry.

## 6. Testing

- Runtime unit tests: registry (install from folder and GitHub tarball with a mocked fetch, name rules, replace, remove, enable, import from a fake `~/.claude.json` and fake skill folders, 0600 mode, no secrets in `catalog_get` or `list_capabilities`); active skills view (enabled, disabled, ego auto); Claude options per `allowWrites` and MCP servers; Codex args; install tools blocked on reject and timeout; `agent_catalog` contents; `/mcp` reply with a fake server that works and one that fails; `/<skill>` rewrite per engine; ego detection with a fake home.
- PC: Settings → Skills & MCP (list, toggle, add, remove, import), write toggle, `/` autocomplete keyboard flow.
- Mobile: `/` autocomplete, read-only Settings list.
- Database: pgTAP check that an authenticated user can update `agent_catalog` on their own device only.
- Live check: a Claude run that writes a file in a workspace folder and fails outside it; asking Tarry to install a skill from GitHub and approving the card; one run that uses a registered skill via `/`; `/mcp` with `home-assistant` imported and on; one run that calls a Home Assistant tool.

## Risks

- Codex reads `$CODEX_HOME/skills` (deprecated location) and takes streamable-HTTP headers as `http_headers`; both come from the Codex source via documentation lookup, not from a live run. The folder name and key name are constants in `codexConfig.ts`.
- `workspace-write` denies network by default, so ego-browser works on Claude Code only; the Codex sandbox is not widened.
- Claude Code's sandbox depends on OS support; with `failIfUnavailable` it stops the run rather than running Bash unsandboxed.
- A skill installed by chat can carry scripts. The approval card and the Settings warning are the only gate; Tarry does not scan skill contents.
- `registry.json` holds MCP tokens in a 0600 file, like `~/.claude.json` does, not in the keychain.
- An MCP server turned on in Tarry can be used from the phone, through the relay.
