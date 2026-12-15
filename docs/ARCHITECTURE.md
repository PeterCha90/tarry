# Tarry Architecture (implementation contract)

Source of truth for requirements: `PRD.md`, `docs/UI-CATALOG.md`. This file fixes the
repo layout and the cross-component contracts so each part can be built in parallel.

## Repo layout (pnpm workspace)

```
packages/shared     @tarry/shared   TS types + zod schemas shared by every app
packages/a2ui       @tarry/a2ui     platform-agnostic A2UI v0.9 message processor + Tarry catalog validation
apps/runtime        @tarry/runtime  Node/TS Agent Runtime (Tauri sidecar on the Core PC)
apps/pc             @tarry/pc       Tauri 2 + React 19 + Vite desktop app
apps/mobile         @tarry/mobile   Expo (React Native) app
apps/relay          @tarry/relay    Cloudflare Worker: file relay (R2 + Durable Object) + memory backup
supabase/           migrations, RLS, edge functions, seed
```

Node 24, pnpm 11, TypeScript strict, ESM. Tests: Vitest (TS packages), Jest via
`jest-expo` (mobile), `cargo test` (Tauri Rust side).

## Backend: Supabase

- Tables = PRD section 6, all with RLS `user_id = auth.uid()`. `users` is `auth.users`
  plus `public.profiles`.
- Extra columns needed by the contracts below:
  - `devices`: `memory_enabled bool`, `memory_status text`, `public_key text`
    (Ed25519, base64), `revoked_at timestamptz`, `platform text` (macos/windows/ios/android).
  - `messages`: `conversation_id uuid`, `status text` (streaming/complete/error),
    `surface_ids text[]`.
  - `conversations`: id, user_id, title, created_at (CHAT-8 deletes per conversation).
  - `agent_jobs`: `conversation_id`, `requested_by_device_id`, `signature text`,
    `kind text` (chat/memory_list/memory_search/memory_delete/handoff/wiki_graph/wiki_page/wiki_search/wiki_delete), `payload jsonb`,
    `result jsonb`, `error text`, `started_at`, `finished_at`.
  - `pairing_codes`: code (6 digits), user_id, core_device_id, expires_at (5 min), used_at.
- Realtime: private broadcast channel `user:{user_id}` (RLS on `realtime.messages`
  so only that user can join). Broadcast event name `agui`, payload = one AG-UI event
  wrapped as `{ runId, seq, event }`. `seq` increases per run so clients reorder.
  Large events (> 200 KB) are not broadcast: write to DB and broadcast
  `{ runId, seq, ref: { table, id } }`.
- Postgres changes (`postgres_changes`) are used for todos, bookmarks, calendar_events,
  messages, devices, agent_jobs.
- Edge functions (Deno): `pair-device`, `force-release-core`, `google-oauth`,
  `calendar-sync`, `send-reminders` (pg_cron every minute), `relay-token`
  (mints short-lived HMAC token for the Cloudflare relay), `delete-account`.

## AG-UI over Realtime

- Event types from `@ag-ui/core` 1.0.x. `@tarry/shared` re-exports them plus helpers.
- Runtime emits events for each job; Core PC's own app also receives them over
  `http://127.0.0.1:<port>/events` (SSE) for lower latency.
- On RUN_FINISHED the runtime writes the final agent message (+ surfaces into
  `ui_surfaces`). Late-joining clients load from DB (MESSAGES_SNAPSHOT equivalent).
- Shared state (STATE_SNAPSHOT): `{ coreOnline, engine, availableEngines, queueLength, memoryStatus }`.
  Runtime also updates `devices.last_seen_at` every 30 s; clients treat Core as
  offline when `last_seen_at` is older than 90 s.

### Wire details (fixed during implementation)

- `RUN_STARTED.threadId` = conversation id.
- A2UI surfaces: `ACTIVITY_SNAPSHOT` with `activityType: "a2ui-surface"` and
  `content = { operations: A2uiMessage[] }`; `ACTIVITY_DELTA` patches that content.
- `{ref}` envelopes point at a row whose `event` column holds the AG-UI event.
- Jobs without a message (memory_*, agent actions, handoff) store `message_id = null`
  and are signed with `message_id: ''`.
- Relay token: `base64url(JSON {user_id, device_id, exp}) "." base64url(HMAC-SHA256)`,
  10 min, minted by `relay-token`, verified by the Worker.

## Job flow (remote AI request)

1. Client inserts `messages` (role=user) and `agent_jobs` (status=queued, signature =
   Ed25519 over `job.id|message_id|kind|sha256(payload)` with the device key; private key
   in OS keychain / SecureStore).
2. Runtime on Core subscribes to `agent_jobs` inserts, verifies the signing device is
   non-revoked and belongs to the user, processes jobs FIFO, sets running/done/failed.
3. Offline Core: jobs stay queued; runtime drains them in order on start.

## Engines (runtime)

- Claude Code: spawn `claude -p --output-format stream-json --verbose` with
  `ANTHROPIC_API_KEY` from keychain (API-key mode only, PRD 5.9).
- Codex: spawn `codex exec --json` with `OPENAI_API_KEY` from keychain.
- Ollama: HTTP `http://127.0.0.1:11434/api/chat` with tools (function calling).
- Each adapter maps its stream to AG-UI events. Tools exposed to engines through
  a local MCP server (`render_ui`, `create_todo`, `create_event`, `save_bookmark`, `list_*`, `confirm_action`,
  `search_archive`, `read_archive_item`, `search_wiki`, `read_wiki_page`, plus catalog tools); Ollama gets the same
  tools as function definitions. There is no `memory_*` tool: memory reaches the engine as a per-turn block.
- Engine detection: look up binaries on PATH and `ollama` HTTP ping.
- ai-memory: sidecar binary, `127.0.0.1` only, bearer token; runtime calls its MCP HTTP
  endpoint `/mcp`. Missing binary => memory features report `unavailable`, app still works.
- Memory cards: after a chat reply the runtime stores the page at once (title = the question), then asks the engine
  that answered (`EngineManager.oneShot`, 20 s) for `{title, description}` and rewrites the page: `# title`, then
  `> description ¶`, then the exchange. ai-memory does not return `abstract`; `memory_recent` returns the flattened
  start of the body, so the `¶`-terminated quote is how the description is read back. `MemoryBackfill` does the same
  once for older pages (newest first, only while no job runs; ledger `memory-summaries.json` in the state dir).
  Details: `docs/notes/memory-summaries-report.md`.
- Wiki (the 기억 screen, `apps/runtime/src/wiki/`): Karpathy-style LLM wiki on the Core PC under
  `<stateDir>/wiki/` (`index.md`, `log.md`, `SCHEMA.md`, `manifest.json`, `sources/<kind>/<key>.md`,
  `topics/<slug>.md`). Raw sources are 보관소 (notes-conversation messages, `notepad_notes`, `storage_files`) and
  ai-memory conversation pages; `WikiSync` reads new or changed ones with the user's engine (`oneShot`, one JSON
  answer: title, summary, topics) while no job runs, at most 25 per pass, and writes source pages linked to topic
  pages. Links are the knowledge graph's edges. Each chat turn gets the best matching pages as
  `<tarry_wiki untrusted="true">`. Follows `devices.memory_enabled`. Design:
  `docs/superpowers/specs/2026-12-12-wiki-knowledge-graph-design.md`.

## A2UI

- Version 0.9 messages: `createSurface`, `updateComponents`, `updateDataModel`,
  `deleteSurface`. Catalog id `https://tarry.app/catalogs/tarry/v1/catalog.json`.
- `@tarry/a2ui` owns: zod schema per catalog component (from UI-CATALOG.md),
  `validateMessages()` returning precise errors for the agent retry loop (max 2),
  and a pure `SurfaceStore` reducer (messages -> surface tree + data model) used by
  both renderers. If `@a2ui/web_core` is DOM-free it may be wrapped; otherwise implement.
- Actions: catalog `action` objects become either a local action (handled by the
  app: todo toggle, event create) or an agent action (new `agent_jobs` row, kind=chat,
  payload `{ action, surfaceId, context }`).
- Design tokens (colors, spacing, radius, chart palettes: 10 categorical, 9 sequential)
  live in `@tarry/shared/tokens` and are used by both renderers.

## File relay (Cloudflare)

- Worker routes: `POST /files` (multipart or stream, max 100 MB, client-encrypted
  AES-GCM blob), `GET /files/:id`, `POST /files/:id/ack`, `POST /backups`,
  `GET /backups`, `GET /backups/:id`, `DELETE /backups/:id`.
- Auth: `Authorization: Bearer <relay token>` minted by Supabase edge fn `relay-token`
  (HMAC-SHA256 with shared secret `RELAY_HMAC_SECRET`, claims: user_id, device_id, exp).
- Buckets: `tarry-relay` (file transfers) and `tarry-memory-backups` (never auto-deleted
  by relay rules; keep last 7 per user).
- Durable Object per transfer tracks target device ids captured at upload time and
  acked ids; deletes object when all acked; Cron Trigger hourly deletes > 48 h.
- Worker mirrors state to Supabase `file_transfers` via service role key.

## Clients

- Shared screens on both PC and mobile: sign up / sign in (email+password, email OTP),
  chat (streaming, A2UI surfaces, engine picker, Core online badge, offline queue
  notice, file attach), Todo (category tabs incl. "전체", due date, reminders),
  Bookmark (category list, search, read/unread), Calendar (Google connect on first
  entry, month/week/day), Memory (list/search/delete via jobs), Settings (devices,
  force release with re-auth, profile 10 dog presets + upload, agent name,
  reminder defaults, subscription status).
- PC only: Core Device onboarding wizard (register core, detect engines, API keys
  into keychain, start ai-memory, show recovery key once, profile, QR pairing code),
  runtime sidecar lifecycle.
- Mobile only: QR scan pairing, push registration (the phone's own APNs / FCM token, as `apns:<token>` / `fcm:<token>` -> devices.push_token; `send-reminders` sends straight to Apple and Firebase).
- UI language: Korean.

## Environment

- Local: `supabase start` (Docker), `wrangler dev`, Expo dev client, `tauri dev`.
- Env names: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  `RELAY_URL`, `RELAY_HMAC_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
  `TOKEN_ENCRYPTION_KEY`. Client apps read `EXPO_PUBLIC_*` / `VITE_*` variants.
- Never commit secrets; `.env.example` files only.
