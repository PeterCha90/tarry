# Sidecar contracts (apps/pc)

## Runtime sidecar (`@tarry/runtime`)

Tauri `externalBin` entry: `binaries/tarry-runtime`. At build time Tauri expects the file
`src-tauri/binaries/tarry-runtime-<target-triple>[.exe]` (for example
`tarry-runtime-aarch64-apple-darwin`, `tarry-runtime-x86_64-pc-windows-msvc.exe`).

`pnpm --filter @tarry/pc sidecar` (`scripts/prepare-sidecar.mjs`, run automatically before every
`pnpm tauri ...`) builds `@tarry/runtime` with `bun build --compile` and copies the executable to that path.
`bun build --compile` targets the machine it runs on, so build each OS/arch on its own machine. Without bun
and without a previous build the script falls back to `ensure-sidecars.mjs` (a placeholder shell script so
`cargo check` works); the real binaries are git-ignored.

**stdin**: one JSON config object (`apps/runtime/src/config.ts`). The webview builds it
(`src/data/live/runtime.ts`: `supabase`, `session`, `device`, `engines.defaultEngine`, `workspaces`, `http`),
Rust (`build_runtime_config`) overwrites the secret-bearing keys, whatever the webview sent for them:

```json
{ "supabase": {"url": "", "anonKey": ""}, "session": {"accessToken": "", "refreshToken": ""},
  "device": {"id": ""}, "workspaces": ["/Users/me/projects"],
  "engines": { "defaultEngine": "ollama",
               "anthropicApiKey": "<keychain engine-key:claude-code>", "openaiApiKey": "<keychain engine-key:codex>" },
  "memory": { "baseUrl": "http://127.0.0.1:<port>", "token": "<keychain ai-memory-token>" },
  "devicePublicKey": "<base64 Ed25519, diagnostics only>" }
```

`memory.baseUrl`/`token` are present only while the ai-memory sidecar is ready. The pipe stays open: closing
stdin stops the runtime. Commands after the first line are not used; the webview talks to the runtime's
loopback HTTP (`POST /control`, `GET /events`) with the per-launch token from the `ready` line.

**stdout**: NDJSON, one object per line (`apps/runtime/src/status.ts`); every `type` below is forwarded as
`{ kind: "status", status }` on the `tarry://runtime` event. Lines that are not JSON become `log` events,
process exit becomes `{ kind: "exit", code, expected }` (exit code 3 = revoked).

| `type` | Payload | Rust state |
|---|---|---|
| `booting` | | starting |
| `ready` | `port`, `mcpPort`, `controlToken`, `pid`, `version` (kept in `runtime_status().ready`) | ready |
| `state` | `state: SharedState` | ready |
| `session` | rotated `accessToken` / `refreshToken` (forwarded, never stored in Rust) | unchanged |
| `error` | `code`, `message`, `fatal` | error when fatal |
| `revoked` | `reason`, `deviceId` (kept in `runtime_status().revoked`) | stopped |
| `stopped` | | stopped |
| `status` (legacy) | `state`: starting / ready / busy / error / stopped | as named |

The tray label follows the state (`ready` = online).

## ai-memory sidecar

Optional. Lookup order: `TARRY_AI_MEMORY_BIN`, `<resources>/binaries/ai-memory-<triple>`, next to
the executable, then PATH. Missing binary => status `unavailable` (event `tarry://memory`), the
app keeps working. It is started on `127.0.0.1:<free port>` with a generated 32-byte bearer token
(keychain slot `ai-memory-token`), data under the app data dir. The CLI flags live in
`ai_memory::build_args` and must be verified against the pinned ai-memory version in phase 2.

## Keychain slots (service `app.tarry.desktop`)

`device-private-key` (Ed25519 seed; `device_secret_key` hands it to the webview, memory only, so `@tarry/client` can sign jobs with `signJob`), `ai-memory-token`, `backup-key` (derived from the
recovery key, never the recovery key itself), `engine-key:claude-code`, `engine-key:codex`,
`engine-key:ollama`. The frontend can only write/delete `engine-key:*` and can only learn whether a
secret exists.

## Tauri commands

`secret_set|secret_exists|secret_delete`, `device_public_key|device_has_key|device_sign|device_secret_key|device_import_key`,
`recovery_generate|recovery_verify|recovery_commit|recovery_discard|recovery_restore`,
`engines_detect`, `runtime_start|runtime_stop|runtime_restart|runtime_status|runtime_send`,
`memory_start|memory_stop|memory_status`, `platform_info`, `save_download` (raw body = file bytes, header `x-file-name`; saves to ~/Downloads/Tarry without overwriting), `open_external` (https / loopback only). TS wrappers: `src/native/bridge.ts`.
