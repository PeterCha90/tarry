# Agent Skills and MCP Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tarry gets its own registry of skills and MCP servers that every engine uses, managed from PC Settings or by asking Tarry in chat, plus write access, ego-browser auto-enable, `/` autocomplete, `/mcp` and `/<skill>` in chat.

**Architecture:** A new runtime module `apps/runtime/src/catalog/` owns `~/.tarry/agent/` (skill folders and `registry.json`). Before each run it hands the engine a `RunCapabilities` (skill folders, MCP servers); Claude gets them as a local plugin and `mcpServers`, Codex through its isolated `CODEX_HOME`. PC Settings talks to it over the runtime's `POST /control`; chat tools call it after an approval card. Phase 2 publishes a secret-free summary to `devices.agent_catalog` so PC and mobile can autocomplete.

**Tech Stack:** TypeScript, Node 24, vitest (runtime, shared, PC), jest (mobile), zod 4, `@anthropic-ai/claude-agent-sdk` 0.3.337, `@modelcontextprotocol/sdk` 1.32.2, `yaml` 2.9.1 (new), Supabase Postgres + pgTAP, React (PC, Tauri 2), React Native (Expo).

**Spec:** `docs/superpowers/specs/2026-12-08-agent-skills-mcp-design.md`

## Global Constraints

- Work in `/Users/peter/orca/projects/tarry-agent-skills` on branch `feat/agent-skills`. It has no `node_modules`: run `pnpm install` once before Task 1, then `pnpm --filter @tarry/runtime test` must pass before any change.
- Dependencies are pinned to exact versions (no `^`). The only new dependency is `yaml` `2.9.1` in `apps/runtime`.
- Paths: skill folders `~/.tarry/agent/skills/<name>/`; registry `~/.tarry/agent/registry.json`, mode `0600`; active skills under `<stateDir>/active-skills/`. Tests always pass temp dirs instead of the real home.
- Names: `^[a-z0-9][a-z0-9-]{0,63}$`. `tarry` is reserved for Tarry's own MCP server.
- MCP `env` and `headers` values never leave the runtime except into the engine process. Not in `catalog_get`, `list_capabilities`, logs, `agent_catalog` or `/mcp` replies.
- GitHub skill downloads come only from `https://codeload.github.com/...` through `safeFetch` (`apps/runtime/src/net/fetch.ts`) with `maxBytes: 20 * 1024 * 1024`; a truncated body is an error.
- `/mcp` checks run in parallel, 5 000 ms limit per server.
- `agent_catalog` descriptions are clipped to 200 characters.
- Every user-visible string goes through the existing i18n in Korean and English: `rt()` in `apps/runtime/src/i18n.ts`, `apps/pc/src/i18n/{ko,en}.ts`, `apps/mobile/src/i18n/{ko,en}.ts`.
- Claude's local plugin is named `tarry-skills`, so Claude lists skills as `tarry-skills:<name>`.
- Code comments say why, not what. No new comments for obvious code.
- Commit after each task with the attribution line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Test commands:**
- Runtime: `pnpm --filter @tarry/runtime exec vitest run test/<file>.test.ts`
- Shared: `pnpm --filter @tarry/shared exec vitest run src/<file>.test.ts`
- PC: `pnpm --filter @tarry/pc exec vitest run <path>`
- Mobile: `pnpm --filter @tarry/mobile exec jest <path>`
- Database: `supabase test db` (needs `supabase start`)

**Execution waves (tasks in one wave can run in parallel):**
Phase 1: [1] → [2, 3] → [4, 7, 8] → [5, 6, 9]. Phase 2: [10] → [11, 12, 13, 14].

## Review Focus

1. **A corrupted `registry.json`** (half-written, hand-edited): the runtime keeps working with an empty registry, keeps the broken file aside, and never fails a chat run. Test in Task 1.
2. **A GitHub archive with entries or symlinks that point outside the skill folder** (`../x`, absolute paths, a symlink to `/etc`): the install is refused and nothing lands outside the temp folder. Test in Task 3.
3. **An install that fails midway** (bad frontmatter, name taken, invalid name): no half-copied folder stays in `skills/`, and the registry is unchanged. Test in Task 1.
4. **A skill folder deleted by hand** while still registered: runs skip it, Settings marks it missing, nothing throws. Test in Task 4.
5. **Korean IME Enter in the autocomplete**: Enter pressed while composing Hangul does not pick an item or send. Test in Task 13.

---

## Phase 1

### Task 1: Registry core

**Files:**
- Create: `packages/shared/src/catalog.ts` (view types shared by runtime and PC)
- Modify: `packages/shared/src/index.ts` (export it)
- Create: `apps/runtime/src/catalog/types.ts`, `apps/runtime/src/catalog/skillmd.ts`, `apps/runtime/src/catalog/registry.ts`
- Modify: `apps/runtime/package.json` (add `"yaml": "2.9.1"`)
- Test: `apps/runtime/test/catalog.test.ts`

**Interfaces:**
- Produces, in `packages/shared/src/catalog.ts`:
  ```ts
  export type SkillSource = 'local' | 'github' | 'claude-code' | 'ego';
  export type McpType = 'stdio' | 'http' | 'sse';
  export type McpServerSpec =
    | { type: 'stdio'; command: string; args?: string[]; env?: Record<string, string> }
    | { type: 'http' | 'sse'; url: string; headers?: Record<string, string> };
  export interface SkillView { name: string; description: string; enabled: boolean; source: SkillSource; origin: string; missing?: boolean }
  export interface McpView { name: string; type: McpType; enabled: boolean; source: 'manual' | 'claude-code'; target: string; codex: boolean }
  export interface FoundSkill { name: string; description: string; path: string; from: 'claude-code' | 'agents' | 'codex' }
  export interface FoundMcp { name: string; type: McpType; from: 'claude-code' }
  export interface BuiltinTool { name: string; description: string }
  export interface CatalogView { skills: SkillView[]; mcp: McpView[]; found: { skills: FoundSkill[]; mcp: FoundMcp[] }; builtin: BuiltinTool[] }
  ```
  `McpView.target` is the command (stdio) or the URL without query string (http/sse). `codex` is `true` until Task 6 says otherwise.
- Produces, in `apps/runtime/src/catalog/`:
  ```ts
  export const NAME_RE: RegExp;            // /^[a-z0-9][a-z0-9-]{0,63}$/
  export class CatalogError extends Error {
    constructor(message: string, readonly code: 'invalid_name' | 'reserved' | 'exists' | 'not_found' | 'bad_skill' | 'too_large' | 'multiple' | 'download_failed' | 'unsafe_archive', readonly details?: unknown);
  }
  export function parseSkillMd(text: string): { name: string; description: string; body: string }; // throws CatalogError('bad_skill')
  export interface StagedSkill { name: string; description: string; source: SkillSource; origin: string; dir: string; cleanup(): Promise<void> }
  export interface CatalogOptions { agentDir: string; homeDir: string; stateDir: string; log: Logger; download?: (url: string) => Promise<Buffer> }
  export class Catalog {
    constructor(o: CatalogOptions);
    list(): Promise<CatalogView>;
    stageSkill(source: string): Promise<StagedSkill>;           // Task 1: local folder; Task 3 adds GitHub URLs
    commitSkill(staged: StagedSkill, o?: { replace?: boolean }): Promise<SkillView>;
    installSkill(source: string, o?: { replace?: boolean }): Promise<SkillView>; // stage + commit
    removeSkill(name: string): Promise<void>;
    addMcp(name: string, spec: McpServerSpec, o?: { replace?: boolean; source?: 'manual' | 'claude-code' }): Promise<McpView>;
    removeMcp(name: string): Promise<void>;
    setEnabled(kind: 'skill' | 'mcp', name: string, enabled: boolean): Promise<void>;
    skillDir(name: string): string;                             // source 'ego' → its origin; else <agentDir>/skills/<name>
    onChange(cb: () => void): () => void;
  }
  ```
  Registry file shape: `{ v: 1, skills: Record<name, { enabled, source, origin, installedAt }>, mcp: Record<name, McpServerSpec & { enabled, source, installedAt }> }`.

- [ ] **Step 1: Write the failing tests** in `apps/runtime/test/catalog.test.ts`, each with a fresh temp `agentDir`, `homeDir`, `stateDir`:
  - `parses SKILL.md frontmatter`: `parseSkillMd('---\nname: pdf\ndescription: >\n  Read PDFs\n---\n# Body')` returns `{ name: 'pdf', description: 'Read PDFs', body: '# Body' }`; missing `name` or `description` throws `CatalogError` with `code: 'bad_skill'`.
  - `installs a skill from a local folder`: after `installSkill(dir)`, `<agentDir>/skills/pdf/SKILL.md` exists, `list()` has `{ name: 'pdf', enabled: true, source: 'local', origin: dir }`, and `registry.json` mode is `0o600`.
  - `rejects invalid and taken names`: frontmatter `name: My Skill` → `invalid_name`; installing `pdf` twice → `exists`; with `{ replace: true }` it succeeds and the old files are gone.
  - `failed install leaves nothing behind` (Review Focus 3): a folder with bad frontmatter and a second install of a taken name both leave `skills/` with only the earlier entries and `registry.json` byte-identical.
  - `adds and removes MCP servers`: `addMcp('ha', { type: 'http', url: 'https://ha.local/mcp?x=1', headers: { Authorization: 'Bearer s3cret' } })` → `list().mcp[0]` is `{ name: 'ha', type: 'http', target: 'https://ha.local/mcp', enabled: true, source: 'manual', codex: true }`; `JSON.stringify(await list())` does not contain `s3cret`; `addMcp('tarry', ...)` → `reserved`; `removeMcp('nope')` → `not_found`.
  - `toggles enabled`: `setEnabled('skill', 'pdf', false)` → `list()` shows `enabled: false`; unknown name → `not_found`.
  - `recovers from a corrupted registry file` (Review Focus 1): write `{"v":1,"skills":` to `registry.json`; `list()` resolves with empty `skills`/`mcp`, a file matching `registry.json.broken-*` exists, and a following `addMcp` succeeds.
  - `serializes concurrent changes`: `Promise.all` of ten `addMcp('s'+i, ...)` → all ten present in `list()`.
  - `notifies on change`: the `onChange` callback runs once per successful change and not on a failed one.

- [ ] **Step 2: Run the tests and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalog.test.ts`
  Expected: FAIL, `Cannot find module '../src/catalog/registry.js'`.

- [ ] **Step 3: Implement** the shared types, `types.ts` (`NAME_RE`, `CatalogError`, zod schema for the registry file), `skillmd.ts` (frontmatter via `yaml`'s `parse`), and `registry.ts`.
  - Changes run one at a time through a promise chain held by the instance.
  - Writes go to a temp file in the same folder, then `rename`, with mode `0o600`; the agent folder is created `0o700`.
  - A commit copies the staged folder to `skills/.tmp-<random>` and renames it into place; with `replace`, the old folder is renamed aside first and removed after the new one is in place.
  - Unparseable registry: rename to `registry.json.broken-<Date.now()>`, log a warning, start empty.

- [ ] **Step 4: Run the tests and see them pass**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalog.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add packages/shared/src apps/runtime/src/catalog apps/runtime/test/catalog.test.ts apps/runtime/package.json pnpm-lock.yaml && git commit -m "Runtime: skill and MCP registry"`

### Task 2: Found-elsewhere items, import, ego-browser

**Files:**
- Create: `apps/runtime/src/catalog/discover.ts`
- Modify: `apps/runtime/src/catalog/registry.ts` (`list()` fills `found` and runs ego detection; add `importFound`)
- Test: `apps/runtime/test/catalogDiscover.test.ts`

**Interfaces:**
- Consumes: `Catalog`, `parseSkillMd`, `CatalogError` from Task 1.
- Produces:
  ```ts
  export function findSkills(homeDir: string): Promise<FoundSkill[]>;   // ~/.claude/skills, ~/.agents/skills, ~/.codex/skills
  export function findMcp(homeDir: string): Promise<Array<FoundMcp & { spec: McpServerSpec }>>; // ~/.claude.json mcpServers
  export function detectEgo(homeDir: string, pathEnv: string | undefined): Promise<{ dir: string } | null>;
  // on Catalog:
  importFound(kind: 'skill' | 'mcp', name: string): Promise<SkillView | McpView>;
  ```

- [ ] **Step 1: Write the failing tests**, with a fake home in a temp dir:
  - `finds skills in other agents' folders`: `~/.claude/skills/a/SKILL.md` and `~/.agents/skills/b/SKILL.md` → `found.skills` has `a` (`from: 'claude-code'`) and `b` (`from: 'agents'`); a folder without `SKILL.md` is ignored; a name already in the registry is not listed.
  - `finds user MCP servers in ~/.claude.json`: top-level `mcpServers` with `ha` (`type: 'http'`), `fs` (no `type`, has `command`) and `lin` (has an `oauth` key) → `found.mcp` names are `['fs', 'ha']`, `fs` has `type: 'stdio'`; project-scoped entries under `projects` are ignored; a missing or invalid `~/.claude.json` gives `[]`.
  - `imports a found skill as a copy`: `importFound('skill', 'a')` → registry entry `source: 'claude-code'`; editing the original `SKILL.md` afterwards does not change `<agentDir>/skills/a/SKILL.md`.
  - `imports a found MCP server with its headers`: `importFound('mcp', 'ha')` → `list().mcp` has `ha` with `source: 'claude-code'`, and the registry file holds the original `headers`.
  - `auto-enables ego-browser`: fake `~/.local/bin/ego-browser` (executable) and `~/.local/share/ego/ego-skills/SKILL.md` → `list().skills` has `{ name: 'ego-browser', source: 'ego', enabled: true }` and `skillDir('ego-browser')` is the ego folder. After `setEnabled('skill', 'ego-browser', false)` a second `list()` keeps it off. Without the command, nothing is added.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogDiscover.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement** `discover.ts` and the `Catalog` changes. `detectEgo` looks for an executable `ego-browser` in each `pathEnv` entry plus `<homeDir>/.local/bin`. The ego entry is created once (`origin` = the ego skill folder) and never re-enabled automatically. When the ego folder disappears, `list()` marks it `missing: true`.

- [ ] **Step 4: Run and see them pass**, plus Task 1's file.
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogDiscover.test.ts test/catalog.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Runtime: list and import skills and MCP servers found on the PC, auto-enable ego-browser"`

### Task 3: Install from GitHub

**Files:**
- Create: `apps/runtime/src/catalog/github.ts`
- Modify: `apps/runtime/src/catalog/registry.ts` (`stageSkill` accepts GitHub URLs)
- Test: `apps/runtime/test/catalogGithub.test.ts`

**Interfaces:**
- Consumes: `Catalog.stageSkill`, `CatalogOptions.download` (Task 1).
- Produces:
  ```ts
  export function parseGithubSource(s: string): { owner: string; repo: string; ref: string | null; path: string } | null;
  export function tarballUrl(src: { owner: string; repo: string; ref: string | null }): string; // https://codeload.github.com/<owner>/<repo>/tar.gz/<ref or HEAD>
  export function defaultDownload(url: string): Promise<Buffer>;   // safeFetch, 20 MB cap, non-200 or truncated → CatalogError
  ```

- [ ] **Step 1: Write the failing tests.** Build fixture archives in the test with the system `tar -czf` from temp folders; inject them through `download`.
  - `parses GitHub sources`: `github.com/acme/skills` → `{ owner: 'acme', repo: 'skills', ref: null, path: '' }`; `https://github.com/acme/skills/tree/main/pdf` → `ref: 'main', path: 'pdf'`; `https://example.com/x` and `/Users/me/skill` → `null`.
  - `installs one skill from a repo`: archive root `acme-skills-abc/SKILL.md` (name `pdf`) → `installSkill('github.com/acme/skills')` gives `source: 'github'`, `origin: 'github.com/acme/skills'`; `download` was called with `https://codeload.github.com/acme/skills/tar.gz/HEAD`.
  - `picks the folder named by the URL path`: archive with `skills/pdf/SKILL.md` and `skills/docx/SKILL.md`, URL `.../tree/main/skills/pdf` → installs `pdf` only.
  - `lists choices when a repo holds several skills`: same archive, no path → rejects with `code: 'multiple'` and `details` equal to `[{ name: 'docx', path: 'skills/docx' }, { name: 'pdf', path: 'skills/pdf' }]`; nothing installed.
  - `rejects archives that escape the folder` (Review Focus 2): an archive containing a symlink `pdf/evil -> /etc` → `unsafe_archive`; an archive with a `../x` entry (build with `tar -czf ... -P` or a hand-built buffer) → `unsafe_archive`; no file written outside the temp dir.
  - `maps download failures`: `download` throwing `CatalogError('too_large')` propagates; a 404 from `defaultDownload` (mock `safeFetch` via `vi.mock`) → `download_failed`.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogGithub.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Extract with `tar -xzf <file> -C <tempdir>` (`execFile`, no shell). Before extracting, list entries with `tar -tzf` and refuse absolute paths and any `..` segment. After extracting, walk the tree with `lstat` and refuse any symlink whose resolved target is outside the skill folder. The temp folder is removed by `cleanup()`.

- [ ] **Step 4: Run and see them pass**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogGithub.test.ts test/catalog.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Runtime: install skills from GitHub"`

### Task 4: Hand the registry to each run

**Files:**
- Create: `apps/runtime/src/catalog/active.ts`
- Modify: `apps/runtime/src/catalog/registry.ts` (add `prepareRun`), `apps/runtime/src/engines/types.ts` (`AdapterInput.capabilities`), `apps/runtime/src/config.ts` (`agentDir`, `engines.allowWrites`), `apps/runtime/src/engines/prompt.ts` (`buildSystemPrompt` skill list), `apps/runtime/src/jobs/processor.ts` (`ProcessorDeps.catalog`, call `prepareRun` in `engineTurn`)
- Test: `apps/runtime/test/catalogRun.test.ts`, `apps/runtime/test/processor.test.ts`

**Interfaces:**
- Consumes: `Catalog`, `skillDir` (Tasks 1–2).
- Produces:
  ```ts
  export interface RunSkill { name: string; description: string; dir: string }
  export interface RunCapabilities {
    pluginRoot: string | null;                 // null when no skill is enabled
    skills: RunSkill[];
    mcpServers: Record<string, McpServerSpec>; // enabled only, `tarry` never included
    egoBrowser: boolean;                       // ego-browser enabled and not missing
  }
  // on Catalog:
  prepareRun(): Promise<RunCapabilities>;
  // AdapterInput gains:
  capabilities?: RunCapabilities;
  // ConfigSchema gains:
  agentDir: z.string().optional()              // default join(homedir(), '.tarry', 'agent')
  engines.allowWrites: z.boolean().default(true) // also in the engines .default(() => ...) object
  // buildSystemPrompt input gains:
  skills?: Array<{ name: string; description: string }>
  egoHint?: boolean
  // ProcessorDeps gains:
  catalog: Catalog
  ```
  Plugin root layout: `<stateDir>/active-skills/<hash>/.claude-plugin/plugin.json` = `{"name":"tarry-skills"}` and `<stateDir>/active-skills/<hash>/skills/<name>` symlinks. `<hash>` is the first 12 hex chars of sha256 over the sorted `name=dir` lines; an existing folder with that hash is reused, other hash folders are removed after a successful build.

- [ ] **Step 1: Write the failing tests**
  - In `catalogRun.test.ts`:
    - `builds the plugin root from enabled skills`: skills `a` (on), `b` (off) → `pluginRoot` has `.claude-plugin/plugin.json` with `name: 'tarry-skills'`, `skills/a` is a symlink to `skillDir('a')`, and there is no `skills/b`; calling `prepareRun()` twice returns the same `pluginRoot`.
    - `no skills means no plugin root`: everything off → `pluginRoot: null, skills: []`.
    - `passes enabled MCP servers with their secrets`: `ha` on with headers, `fs` off → `mcpServers` is exactly `{ ha: { type: 'http', url, headers } }`.
    - `skips a missing skill folder and marks it missing` (Review Focus 4): delete `<agentDir>/skills/a` by hand → `prepareRun()` resolves without `a`, `list()` shows `a` with `missing: true`.
  - In `processor.test.ts`:
    - `hands the run its capabilities`: with a fake catalog whose `prepareRun` returns a known object, the fake engine's `AdapterInput.capabilities` equals it.
    - `lists skills in the Ollama system prompt only`: engine `ollama` → `systemPrompt` contains `/a` and its description; engine `claude-code` → it does not.
    - `hints at ego lite only on this PC and only when it is missing`: `egoBrowser: false` and the job's `v.deviceId` equal to the runtime's `deviceId` → `systemPrompt` contains `ego lite`; a job from another device, or `egoBrowser: true` → it does not.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogRun.test.ts test/processor.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** In `engineTurn`, call `this.d.catalog.prepareRun()` once, pass it as `capabilities`, and pass `skills` to `buildSystemPrompt` only for `ollama`. Update the processor test helper that builds `ProcessorDeps` with a stub catalog. The Ollama line reads, in Korean, `사용할 수 있는 스킬: /<name> (<description>) …. 사용자가 /<name>으로 시작하면 그 스킬을 따른다.`, and the same in English. `egoHint` is `!capabilities.egoBrowser && v.deviceId === this.d.deviceId`, and adds: `실제 브라우저가 필요한 일(로그인된 사이트, 클릭, 입력)을 할 수 없을 때만, ego lite를 설치하면 할 수 있다고 한 번 알려 준다. 검색이나 페이지 읽기에는 권하지 않는다.` / `Only when a task needs a real browser (a logged-in site, clicks, forms) and you cannot do it, mention once that installing ego lite would let you. Never suggest it for search or reading pages.`

- [ ] **Step 4: Run and see them pass**, plus the whole runtime suite.
  Run: `pnpm --filter @tarry/runtime test`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Runtime: give each run the enabled skills and MCP servers"`

### Task 5: Claude Code options (skills, MCP, write access, ego)

**Files:**
- Modify: `apps/runtime/src/engines/claude.ts` (`claudeQueryOptions`, `childEnv` PATH)
- Test: `apps/runtime/test/claude.test.ts`

**Interfaces:**
- Consumes: `AdapterInput.capabilities`, `config.engines.allowWrites` (Task 4).
- Produces: no new exports; `claudeQueryOptions` keeps its signature.

- [ ] **Step 1: Write the failing tests** (`claudeQueryOptions(config, input, '/bin/claude', new AbortController())`):
  - `adds the skills plugin`: capabilities with `pluginRoot: '/p'` → `plugins` equals `[{ type: 'local', path: '/p', skipMcpDiscovery: true }]` and `skills` is `'all'`; `pluginRoot: null` → neither key present.
  - `merges registry MCP servers`: `mcpServers` has `tarry` (unchanged) and `ha: { type: 'http', url, headers }`; stdio `fs` becomes `{ type: 'stdio', command, args, env }`; `allowedTools` contains `mcp__tarry`, `mcp__ha`, `mcp__fs`.
  - `allows writes inside cwd`: `allowWrites: true` → `allowedTools` contains `Write` and `Edit`, `permissionMode` is `'acceptEdits'`, `sandbox` equals `{ enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false }`; an explicit `claudePermissionMode: 'plan'` wins over `acceptEdits`.
  - `stays read-only when writes are off`: `allowWrites: false` → no `Write`/`Edit`, no `sandbox`, no `permissionMode` (unless configured).
  - `lets ego-browser reach the browser`: `allowWrites: true, egoBrowser: true` → `sandbox.excludedCommands` equals `['ego-browser:*']`, `allowedTools` contains `Bash(ego-browser:*)`, and `env.PATH` ends with `<homedir>/.local/bin`.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/claude.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Keep `settingSources: []`. `failIfUnavailable` stays unset: without an OS sandbox, Bash is simply not auto-approved, and headless mode denies it. Excluded commands still go through permissions, which is why `Bash(ego-browser:*)` is added to `allowedTools`.

- [ ] **Step 4: Run and see them pass**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/claude.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Claude engine: registry skills and MCP servers, write access in a sandbox, ego-browser"`

### Task 6: Codex options (skills, MCP, write access)

**Files:**
- Create: `apps/runtime/src/engines/codexConfig.ts`
- Modify: `apps/runtime/src/engines/codex.ts` (`codexArgs`, run setup), `apps/runtime/src/catalog/registry.ts` (`McpView.codex`)
- Test: `apps/runtime/test/codex.test.ts`

**Interfaces:**
- Consumes: `AdapterInput.capabilities`, `config.engines.allowWrites`, `codexHome(config)`.
- Produces:
  ```ts
  export function codexSupports(spec: McpServerSpec): boolean;
  export function codexConfigToml(servers: Record<string, McpServerSpec>): string; // [mcp_servers.<name>] tables, unsupported servers left out
  export function linkCodexSkills(codexHome: string, skills: RunSkill[]): Promise<void>;
  ```

- [ ] **Step 1: Check Codex's config keys before coding.** Look up Codex 0.167 in Context7 (`/openai/codex`): the folder `codex exec` reads user skills from under `CODEX_HOME`, and the `mcp_servers` keys for stdio (`command`, `args`, `env`) and streamable HTTP (`url`, header keys). Write what you found as a short comment at the top of `codexConfig.ts`. If headers are not supported, `codexSupports` returns `false` for any http server with headers; `sse` is unsupported unless the docs say otherwise. Also check whether `workspace-write` lets a command reach a running local app (ego-browser talks to the ego lite browser); if it does not, add one line to the spec's Risks saying ego-browser works on Claude Code only, and do not widen the sandbox.

- [ ] **Step 2: Write the failing tests**
  - `uses read-only when writes are off`: `allowWrites: false` → args contain `sandbox_mode="read-only"`; `true` → `sandbox_mode="workspace-write"`.
  - `writes registry MCP servers to CODEX_HOME, not argv`: run setup with `ha` (http + headers) and `fs` (stdio + env) → `<codexHome>/config.toml` holds `[mcp_servers.fs]` with `command`, `args`, `env`, mode `0o600`; no argv entry contains the header or env values; `mcp_servers.tarry.*` args are unchanged.
  - `leaves out servers Codex cannot take`: an `sse` server is absent from `config.toml`, and `Catalog.list()` reports it with `codex: false`.
  - `links skills into CODEX_HOME`: two skills → `<codexHome>/<skills folder from Step 1>/<name>` symlinks; a stale link from a previous run is removed.
  - `adds ~/.local/bin to PATH for ego-browser`: `egoBrowser: true` → the Codex process env `PATH` ends with `<homedir>/.local/bin`; `false` → unchanged.

- [ ] **Step 3: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/codex.test.ts`
  Expected: FAIL.

- [ ] **Step 4: Implement.** Serialize TOML with the existing `tomlStr` helper for strings; arrays and inline tables of strings only. Rewrite `config.toml` before each run (same content for the same registry). Use `codexSupports` in `Catalog.list()` for `McpView.codex`.

- [ ] **Step 5: Run and see them pass**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/codex.test.ts test/catalog.test.ts`
  Expected: PASS.

- [ ] **Step 6: Commit** `"Codex engine: registry skills and MCP servers, read-only when writes are off"`

### Task 7: Install and remove by asking Tarry

**Files:**
- Create: `apps/runtime/src/tools/catalogTools.ts`
- Modify: `apps/runtime/src/tools/types.ts` (`ToolContext.catalog`), `apps/runtime/src/tools/handlers.ts` (extract the approval helper, register the tools), `apps/runtime/src/i18n.ts`, `apps/runtime/src/jobs/processor.ts` (put `catalog` in `toolCtx`), `apps/runtime/test/helpers/tool-context.ts`
- Test: `apps/runtime/test/catalogTools.test.ts`

**Interfaces:**
- Consumes: `Catalog` (Tasks 1–3).
- Produces:
  ```ts
  // ToolContext gains:
  catalog: Catalog;
  // handlers.ts, used by confirm_action and the new tools:
  export function askApproval(ctx: ToolContext, card: { title: string; description: string; risk: 'low' | 'medium' | 'high' }): Promise<'approved' | 'rejected' | 'timeout'>;
  // tools: list_capabilities, install_skill, add_mcp_server, remove_skill, remove_mcp_server
  ```
  Schemas: `install_skill { source: string, replace?: boolean }`; `add_mcp_server { name: string, type?: 'stdio'|'http'|'sse', command?: string, args?: string[], env?: Record<string,string>, url?: string, headers?: Record<string,string>, import_from_claude_code?: boolean, replace?: boolean }`; `remove_skill { name }`; `remove_mcp_server { name }`; `list_capabilities {}`.
  Approval cards (ko / en):
  - install: title `스킬 설치: {name}` / `Install skill: {name}`; description `{description}\n출처: {origin}\n스킬은 엔진이 스크립트를 실행하게 할 수 있어요.` / `{description}\nSource: {origin}\nSkills can make the engine run scripts.`; risk `high`.
  - add MCP: `MCP 서버 추가: {name}` / `Add MCP server: {name}`; description `{type} · {target}`; risk `high`.
  - remove: `스킬 삭제: {name}` / `Remove skill: {name}`, `MCP 서버 삭제: {name}` / `Remove MCP server: {name}`; risk `medium`.

- [ ] **Step 1: Write the failing tests** with `makeToolContext` and a real `Catalog` in temp dirs; approve or reject through the fake `ConfirmBroker` as `tools.test.ts` does for `confirm_action`:
  - `installs a skill after approval`: `install_skill { source: <dir> }` shows a card whose title is `스킬 설치: pdf` and description contains the warning; on approve the result is not an error and the skill is listed.
  - `installs nothing when rejected or timed out`: reject → `isError: true`, text contains `rejected`, skill not listed, staged temp folder removed; timeout → same with `timeout`.
  - `lists choices for a multi-skill repo`: `stageSkill` rejecting with `multiple` → no card shown, result lists both names and paths.
  - `adds an MCP server after approval`: card description is `http · https://ha.local/mcp`; `import_from_claude_code: true` with a found `ha` copies it.
  - `never shows secrets`: `list_capabilities` text and every card text contain no header or env value.
  - `confirm_action still works`: the existing `confirm_action` tests keep passing with the extracted helper.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogTools.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Order for install: `stageSkill` → card → `commitSkill` or `cleanup()`. Tool descriptions tell the engine to search the web for a skill's GitHub URL when the user names a skill without a link. `CatalogError` messages go through `rt` keys per code.

- [ ] **Step 4: Run and see them pass**, plus `tools.test.ts` and `mcp.test.ts`.
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogTools.test.ts test/tools.test.ts test/mcp.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Runtime: install skills and MCP servers by asking Tarry, after approval"`

### Task 8: Control API and runtime wiring

**Files:**
- Modify: `apps/runtime/src/http/server.ts` (`ControlCommandSchema`), `apps/runtime/src/runtime.ts` (create the `Catalog`, pass it to the processor, handle the commands)
- Test: `apps/runtime/test/http.test.ts`, `apps/runtime/test/catalogControl.test.ts`

**Interfaces:**
- Consumes: `Catalog` (Tasks 1–3), `ProcessorDeps.catalog` (Task 4).
- Produces control commands and their results:
  | action | body | result |
  |---|---|---|
  | `catalog_get` | – | `{ catalog: CatalogView }` |
  | `skill_install` | `source: string, replace?: boolean` | `{ skill: SkillView }` |
  | `skill_remove` | `name` | `{ removed: name }` |
  | `mcp_add` | `name, server: McpServerSpec, replace?: boolean` | `{ mcp: McpView }` |
  | `mcp_remove` | `name` | `{ removed: name }` |
  | `catalog_set_enabled` | `kind: 'skill'\|'mcp', name, enabled: boolean` | `{ ok: true }` |
  | `catalog_import` | `kind: 'skill'\|'mcp', name` | `{ skill }` or `{ mcp }` |
  The `CatalogView.builtin` list is `TOOL_DEFS` names with the first sentence of each description.

- [ ] **Step 1: Write the failing tests**
  - `http.test.ts`: `ControlCommandSchema.parse` accepts each new action with a valid body and rejects `catalog_set_enabled` without `enabled`.
  - `catalogControl.test.ts`: a `Runtime`-level `control()` call (with the test config pointing `agentDir` and `stateDir` at temp dirs) for `mcp_add` then `catalog_get` returns the server without headers; `skill_remove` of an unknown name rejects with the `not_found` message.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/http.test.ts test/catalogControl.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** The `Catalog` is created in `Runtime.start()` with `agentDir: config.agentDir ?? join(homedir(), '.tarry', 'agent')`, `homeDir: homedir()`, `stateDir: resolveStateDir(config)`. `CatalogError` reaches the HTTP layer as a thrown `Error` with its localized message, like other control errors.

- [ ] **Step 4: Run and see them pass**, plus the full runtime suite and typecheck.
  Run: `pnpm --filter @tarry/runtime test && pnpm --filter @tarry/runtime typecheck`
  Expected: PASS, no type errors.

- [ ] **Step 5: Commit** `"Runtime: control commands for skills and MCP servers"`

### Task 9: PC Settings for skills, MCP and write access

**Files:**
- Modify: `apps/pc/src/data/ports.ts` (`CatalogPort`, `SettingsState.allowWrites`, `SettingsPort.setAllowWrites`, `TarryClient.catalog`), `apps/pc/src/data/live/liveClient.ts`, `apps/pc/src/data/live/runtime.ts` (`buildConfig`, `reloadConfig`), `apps/pc/src/data/live/platform.ts` (`LocalSettings.allowWrites`, default `true`), `apps/pc/src/data/mock/client.ts`, `apps/pc/src/data/hooks.ts` (`useCatalog`, `useSettings`), `apps/pc/src/screens/settings/SettingsScreen.tsx` (NAV entry, write toggle in `EngineSection`), `apps/pc/src/i18n/{ko,en}.ts`
- Create: `apps/pc/src/screens/settings/SkillsSection.tsx`
- Test: `apps/pc/src/screens/settings.test.tsx`, `apps/pc/src/data/mock/client.test.ts`

**Interfaces:**
- Consumes: control commands from Task 8, `CatalogView` types from `@tarry/shared`.
- Produces:
  ```ts
  export interface CatalogPort {
    get(): Promise<CatalogView>;
    installSkill(source: string, replace?: boolean): Promise<void>;
    removeSkill(name: string): Promise<void>;
    addMcp(name: string, server: McpServerSpec, replace?: boolean): Promise<void>;
    removeMcp(name: string): Promise<void>;
    setEnabled(kind: 'skill' | 'mcp', name: string, enabled: boolean): Promise<void>;
    importFound(kind: 'skill' | 'mcp', name: string): Promise<void>;
  }
  export function useCatalog(): { view: CatalogView | null; loading: boolean; error: string | null; reload(): Promise<void> } & Omit<CatalogPort, 'get'>;
  ```
  Live `CatalogPort` calls `runtime.control({ action: ... })`. `buildConfig` sends `engines.allowWrites`; `reloadConfig` sends `{ workspaces, engines: { allowWrites } }`.
  Copy (ko / en):
  - Section `스킬 & MCP` / `Skills & MCP`, desc `태리가 쓸 수 있는 스킬과 MCP 서버예요.` / `Skills and MCP servers Tarry can use.`
  - Warning `스킬은 엔진이 스크립트를 실행하게 할 수 있어요. 믿을 수 있는 것만 추가하세요. 켜 둔 항목은 폰에서 태리에게 시킬 때도 쓰여요.` / `Skills can make the engine run scripts, so add only ones you trust. Anything turned on is also used when you ask Tarry from your phone.`
  - Groups `기본 제공` / `Built in`, `스킬` / `Skills`, `MCP 서버` / `MCP servers`, `이 컴퓨터에서 발견` / `Found on this computer`; ego badge `자동 (ego lite)` / `auto (ego lite)`; missing badge `폴더 없음` / `Folder missing`; Codex badge `Codex 미지원` / `Not on Codex`.
  - Write toggle `파일 쓰기 허용` / `Allow file writes`, hint `엔진이 작업 폴더 안에서만 파일을 만들고 고쳐요.` / `Engines create and edit files only inside the working folder.`

- [ ] **Step 1: Write the failing tests** (mock client):
  - `shows the four groups`: the section renders the warning, built-in tool names, a skill with a switch, an MCP server with its target, and a found item with an Import button.
  - `toggles, removes and imports`: clicking a switch calls `setEnabled('skill', name, false)`; Remove calls `removeSkill`; Import calls `importFound`; the list reloads after each.
  - `adds a skill from a path or GitHub URL`: typing into the source input and pressing Add calls `installSkill(value)`; an error from the port shows as a toast.
  - `adds an MCP server`: filling name, type `http`, URL and one header row calls `addMcp('ha', { type: 'http', url, headers: { Authorization: 'Bearer x' } })`.
  - `only on the core PC`: with `isThisDeviceCore: false` the section is not rendered.
  - `write toggle reaches the runtime`: in `client.test.ts`, `setAllowWrites(false)` updates settings and the live runtime receives `reload_config` with `engines.allowWrites: false` (fake `fetchImpl`).

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/pc exec vitest run src/screens/settings.test.tsx src/data/mock/client.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Follow the existing `Section` / `cat-list` / `cat-row` / `Switch` / `IconButton` patterns of `Workspace()` and `ApiKeys()`. The skill source is a text input (folder path or GitHub URL), like the workspace folder input; no new Tauri plugin. Header and env rows are inputs of type `password` for values.

- [ ] **Step 4: Run and see them pass**, plus the PC suite and typecheck.
  Run: `pnpm --filter @tarry/pc test && pnpm --filter @tarry/pc typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit** `"PC: Settings for skills, MCP servers and file writes"`

---

## Phase 2

### Task 10: Catalog column, shared schema and slash helpers

**Files:**
- Create: `supabase/migrations/20261209000001_agent_catalog.sql`, `supabase/tests/11_agent_catalog.sql`
- Modify: `packages/shared/src/catalog.ts`, `packages/shared/src/entities.ts` (`DeviceSchema.agent_catalog`), `packages/shared/src/database.types.ts` (devices `Row`/`Insert`/`Update`)
- Test: `packages/shared/src/catalog.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const AgentCatalogSchema: z.ZodType<AgentCatalog>;
  export interface AgentCatalog {
    v: 1;
    commands: Array<{ name: string; description: string }>;
    skills: Array<{ name: string; description: string; enabled: boolean }>;
    mcp: Array<{ name: string; type: McpType; enabled: boolean }>;
  }
  export interface SlashItem { kind: 'command' | 'skill'; name: string; description: string }
  export function slashQuery(text: string): string | null;      // '/pd' → 'pd'; '/' → ''; '/pdf x', 'hi', ' /x' → null
  export function filterSlashItems(catalog: AgentCatalog | null, query: string): SlashItem[]; // at most 8
  export function parseSlashCommand(text: string): { name: string; rest: string } | null;  // trims; name lowercased; '/pdf  read this' → { name: 'pdf', rest: 'read this' }
  // DeviceSchema gains: agent_catalog: z.unknown().nullable().optional()
  ```
  Migration: `alter table public.devices add column agent_catalog jsonb;` and `grant update (agent_catalog) on public.devices to authenticated;` (the existing `devices_update` policy already limits rows to the owner).

- [ ] **Step 1: Write the failing tests**
  - `catalog.test.ts`:
    - `slashQuery` cases exactly as in the Interfaces comment.
    - `filterSlashItems orders commands, then name matches, then description matches`: catalog with command `mcp`, skills `pdf` (on, "Read PDFs"), `docx` (on, "Word files, also pdf export"), `xlsx` (off) → query `''` gives `mcp, docx, pdf` (commands first, then skills by name); query `pd` gives `pdf` then `docx`; `xlsx` never appears; `null` catalog gives `[]`.
    - `parseSlashCommand` returns `null` for text not starting with `/` and for `/` alone.
    - `AgentCatalogSchema` rejects `v: 2`.
  - `11_agent_catalog.sql` (pgTAP, modeled on `10_profile_locale.sql`): user A can update `agent_catalog` on A's device; A's update of B's device changes nothing; A still cannot update `is_core`.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/shared exec vitest run src/catalog.test.ts` and `supabase test db`
  Expected: FAIL.

- [ ] **Step 3: Implement** the helpers, schema, migration and the hand edit of `database.types.ts` (`agent_catalog: Json | null` in `Row`, optional in `Insert`/`Update`).

- [ ] **Step 4: Run and see them pass**
  Run: `pnpm --filter @tarry/shared test && supabase test db`
  Expected: PASS, pgTAP count goes up by this file's plan.

- [ ] **Step 5: Commit** `"Shared and database: agent catalog on the device row, slash command helpers"`

### Task 11: Runtime publishes the catalog

**Files:**
- Create: `apps/runtime/src/catalog/publish.ts`
- Modify: `apps/runtime/src/runtime.ts`, `apps/runtime/src/i18n.ts`
- Test: `apps/runtime/test/catalogPublish.test.ts`

**Interfaces:**
- Consumes: `Catalog.list`, `Catalog.onChange` (Task 1), `AgentCatalogSchema` (Task 10).
- Produces:
  ```ts
  export function toAgentCatalog(view: CatalogView, lang: Language): AgentCatalog;
  export function startCatalogPublisher(o: { catalog: Catalog; sb: Sb; deviceId: string; lang: () => Promise<Language>; log: Logger; debounceMs?: number }): () => void; // returns stop
  ```
  `commands` is `[{ name: 'mcp', description: rt(lang, 'cmdMcp') }]` with `cmdMcp` = `MCP 서버 목록과 연결 상태` / `MCP servers and their status`.

- [ ] **Step 1: Write the failing tests**
  - `builds a secret-free catalog`: a view with a 300-character skill description and an MCP server with headers → description is 200 characters, `mcp` entries have only `name`, `type`, `enabled`, and `JSON.stringify` holds no URL, command or header value; the result passes `AgentCatalogSchema`.
  - `publishes at start and after changes`: with `FakeSupabase`, starting the publisher writes `devices.agent_catalog` for the device once; two quick `addMcp` calls produce one more write after `debounceMs: 10`.
  - `a failed write does not throw`: a Supabase error is logged at debug and the publisher keeps going.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogPublish.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement**, and start the publisher in `Runtime.start()` after the processor is created; stop it in `stop()`.

- [ ] **Step 4: Run and see them pass**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogPublish.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Runtime: publish the agent catalog to the device row"`

### Task 12: `/mcp` and `/<skill>` in chat

**Files:**
- Create: `apps/runtime/src/catalog/check.ts`, `apps/runtime/src/catalog/invoke.ts`, `apps/runtime/test/fixtures/mcp-echo-server.mjs`
- Modify: `apps/runtime/src/jobs/processor.ts` (`runChat` command branch, `engineTurn` rewrite, `loadHistory` filter), `apps/runtime/src/i18n.ts`
- Test: `apps/runtime/test/catalogCheck.test.ts`, `apps/runtime/test/processor.test.ts`

**Interfaces:**
- Consumes: `parseSlashCommand` (Task 10), `RunCapabilities` (Task 4), `parseSkillMd` (Task 1).
- Produces:
  ```ts
  export type McpCheck = { ok: true; tools: number } | { ok: false; reason: string };
  export function checkMcpServer(spec: McpServerSpec, timeoutMs?: number): Promise<McpCheck>; // default 5000
  export function mcpReport(rows: Array<{ name: string; type: McpType | 'builtin'; enabled: boolean; check?: McpCheck }>, lang: Language): string;
  export function expandSkillCommand(text: string, caps: RunCapabilities, engine: Engine, lang: Language): Promise<string>;
  ```
  Report lines (ko / en): header `MCP 서버` / `MCP servers`; `- tarry · 기본 제공 · 도구 {n}개` / `- tarry · built in · {n} tools`; `- {name} · {type} · 연결됨, 도구 {n}개` / `connected, {n} tools`; `실패: {reason}` / `failed: {reason}`; `꺼짐` / `off`.
  Rewrite: `claude-code` → `` `tarry-skills:{name}` 스킬을 Skill 도구로 실행해서 이 요청을 처리해 줘.\n\n{rest} `` (en: `` Use the Skill tool to run the `tarry-skills:{name}` skill for this request.\n\n{rest} ``); `codex` → `` `{name}` 스킬을 써서 이 요청을 처리해 줘.\n\n{rest} `` (en: `` Use the `{name}` skill for this request.\n\n{rest} ``); `ollama` → `다음 스킬 지침을 따라 줘 ({name}):\n\n{SKILL.md body}\n\n요청:\n{rest}` (en: `Follow these skill instructions ({name}):\n\n{body}\n\nRequest:\n{rest}`). Unknown or disabled name → `text` unchanged.

- [ ] **Step 1: Write the failing tests**
  - `catalogCheck.test.ts`:
    - `connects to a working stdio server`: the fixture (an `@modelcontextprotocol/sdk` server with one tool `echo`, run with `process.execPath`) → `{ ok: true, tools: 1 }`.
    - `reports a server that does not start`: `command: '/nonexistent/bin'` → `ok: false` with a non-empty reason.
    - `times out`: a fixture flag that never answers `initialize` with `timeoutMs: 200` → `ok: false` within 1 000 ms.
    - `mcpReport` formats the four line kinds exactly as above in ko and en.
  - `processor.test.ts`:
    - `answers /mcp without an engine`: chat job with prompt ` /MCP ` and no engine available → the agent message is complete, contains `MCP 서버`, the result `intent` is `'command'`, and the fake engine was never called.
    - `keeps /mcp out of engine history`: history `[user '/mcp', agent 'MCP 서버…', user 'hi']` → the engine's `history` holds only `hi`.
    - `rewrites /<skill> for the engine and keeps the typed text in memory`: prompt `/pdf summarize a.pdf` with enabled `pdf` on `claude-code` → engine prompt contains `tarry-skills:pdf` and `summarize a.pdf`; the memory record's user text is `/pdf summarize a.pdf`.
    - `leaves unknown commands alone`: `/nope hi` reaches the engine as typed.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/runtime exec vitest run test/catalogCheck.test.ts test/processor.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** `checkMcpServer` uses `Client` from `@modelcontextprotocol/sdk/client/index.js` with `StdioClientTransport`, `StreamableHTTPClientTransport` or `SSEClientTransport`, then `listTools()`, and always closes the transport. In `runChat`, the `/mcp` branch sits before the engine checks, writes one agent message with `engine: null`, skips retitling, and returns `intent: 'command'`. `loadHistory` drops a user message whose `parseSlashCommand` name is `mcp` with empty rest, together with the next agent message.

- [ ] **Step 4: Run and see them pass**, plus the full runtime suite.
  Run: `pnpm --filter @tarry/runtime test`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Runtime: /mcp status reply and /<skill> invocation in chat"`

### Task 13: PC `/` autocomplete

**Files:**
- Create: `apps/pc/src/screens/chat/SlashMenu.tsx`
- Modify: `apps/pc/src/screens/chat/Composer.tsx` (prop `slashCatalog?: AgentCatalog | null`), `apps/pc/src/screens/chat/ChatScreen.tsx`, `apps/pc/src/data/ports.ts` (`CoreStatus.agentCatalog`), `apps/pc/src/data/live/liveClient.ts` and `apps/pc/src/data/mock/client.ts` (fill it from the core device row via `AgentCatalogSchema.safeParse`), `apps/pc/src/styles/app.css`
- Test: `apps/pc/src/screens/chat/slashMenu.test.tsx`

**Interfaces:**
- Consumes: `slashQuery`, `filterSlashItems`, `AgentCatalog` (Task 10).
- Produces: `CoreStatus.agentCatalog: AgentCatalog | null`; `Composer` prop `slashCatalog`. `ChatScreen` passes `core.agentCatalog`, or `undefined` in 메모장.

- [ ] **Step 1: Write the failing tests** (render `Composer` with a catalog of command `mcp` and skills `pdf`, `docx`):
  - `opens on / and filters`: typing `/` shows a `listbox` with options `/mcp`, `/docx`, `/pdf`; typing `/pd` leaves `/pdf` first.
  - `picks with the keyboard`: ArrowDown then Enter sets the textarea to `/docx ` and does not call `onSend`; Tab picks the same way; Esc closes the list and Enter then sends.
  - `Enter while composing does not pick` (Review Focus 5): a `keydown` Enter with `isComposing: true` keeps the list open, the text unchanged, and `onSend` uncalled.
  - `stays closed in notes and without a catalog`: `slashCatalog` `undefined` or `null` → no `listbox`.
  - `closes after a space`: `/pdf ` → no `listbox`.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/pc exec vitest run src/screens/chat/slashMenu.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement.** `SlashMenu` renders above the textarea with `role="listbox"`, options `role="option"`, `aria-selected`, and the textarea gets `aria-activedescendant`. Each option shows `/name` and the description, clipped to one line in CSS.

- [ ] **Step 4: Run and see them pass**, plus the PC suite and typecheck.
  Run: `pnpm --filter @tarry/pc test && pnpm --filter @tarry/pc typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit** `"PC: / autocomplete for commands and skills"`

### Task 14: Mobile `/` autocomplete and Settings list

**Files:**
- Create: `apps/mobile/src/features/chat/SlashMenu.tsx`, `apps/mobile/src/features/settings/SkillsList.tsx`
- Modify: `apps/mobile/src/features/chat/Composer.tsx` (prop `slashCatalog?: AgentCatalog | null`), `apps/mobile/src/app/(tabs)/index.tsx`, `apps/mobile/src/app/(tabs)/settings.tsx`, `apps/mobile/src/data/ports.ts` and `apps/mobile/src/data/clientPorts.ts` (`CoreStatus.agentCatalog`), `apps/mobile/src/data/mock.ts`, `apps/mobile/src/i18n/{ko,en}.ts`
- Test: `apps/mobile/src/slashMenu.test.tsx`

**Interfaces:**
- Consumes: `slashQuery`, `filterSlashItems`, `AgentCatalog` (Task 10).
- Produces: mobile `CoreStatus.agentCatalog: AgentCatalog | null`.
  Copy: Settings section `스킬 & MCP` / `Skills & MCP`; note `설치와 켜고 끄기는 PC에서 하거나 태리에게 말해서 할 수 있어요.` / `Install and switch these on the PC, or ask Tarry.`; badges `켜짐` / `On`, `꺼짐` / `Off`; empty `아직 등록된 스킬이나 MCP 서버가 없어요.` / `No skills or MCP servers yet.`

- [ ] **Step 1: Write the failing tests**
  - `opens on / and picks with a tap`: typing `/` in the composer shows `/mcp`, `/docx`, `/pdf`; pressing `/pdf` sets the input to `/pdf ` and the list closes.
  - `stays closed in notes and without a catalog`.
  - `Settings lists skills and MCP servers read-only`: rows with names and On/Off badges, no switches, and the note text; with `agentCatalog: null` the empty text shows.

- [ ] **Step 2: Run and see them fail**
  Run: `pnpm --filter @tarry/mobile exec jest src/slashMenu.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement**, following the existing Settings section and list row components in `features/settings`.

- [ ] **Step 4: Run and see them pass**, plus the mobile suite and typecheck.
  Run: `pnpm --filter @tarry/mobile test && pnpm --filter @tarry/mobile typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit** `"Mobile: / autocomplete and a read-only Skills & MCP list"`

---

## Final checks (after all tasks)

- [ ] `pnpm -r typecheck && pnpm -r test` pass; `supabase test db` passes.
- [ ] Live checks on the PC (rebuild and reinstall the PC app; push the migration to the hosted database first):
  1. With writes on, ask Claude to create a file in a workspace folder: it appears. Ask it to write to `~/Desktop`: it is refused.
  2. Ask Tarry to install a skill from a GitHub URL, approve the card, see it in Settings.
  3. Import `home-assistant` from "Found on this computer", turn it on, send `/mcp`: it shows connected with a tool count. Ask Tarry something that uses a Home Assistant tool.
  4. Type `/` on PC and on the phone: the list shows `/mcp` and the skills. Run one skill with `/<name>`.
  5. With ego lite installed, ask Claude to open a page with ego-browser: it runs (checks that `excludedCommands` plus `Bash(ego-browser:*)` work together).
