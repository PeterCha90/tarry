# Sidecar contracts (apps/pc)

## Runtime sidecar (`@tarry/runtime`)

Tauri `externalBin` entry: `binaries/tarry-runtime`. At build time Tauri expects the file
`src-tauri/binaries/tarry-runtime-<target-triple>[.exe]` (for example
`tarry-runtime-aarch64-apple-darwin`, `tarry-runtime-x86_64-pc-windows-msvc.exe`).

Until the real build exists, `scripts/ensure-sidecars.mjs` copies
`binaries/tarry-runtime-placeholder.sh` to the host triple (never overwrites a real binary).
The macOS placeholders are committed so `cargo check` works on a fresh checkout. Windows needs a
real `.exe`.

**stdin**: first line is one JSON config object. Rust builds it from the frontend config plus
secrets it injects itself (frontend values for these keys are overwritten):

```json
{ "...frontend fields (userId, deviceId, supabase, workspaceFolders, ...)": "",
  "devicePublicKey": "<base64 Ed25519>",
  "engineKeys": { "claude-code": "sk-ant-...", "codex": "sk-..." },
  "aiMemory": { "url": "http://127.0.0.1:<port>/mcp", "token": "<bearer>" } }
```

`aiMemory` is `null` unless ai-memory is ready. Later lines are `{"type":"command","command":"..."}`;
`shutdown` is sent before the process is killed (also on stdin EOF the runtime must exit).

**stdout**: NDJSON, one object per line.

| `type` | Meaning | Tauri event payload (`tarry://runtime`) |
|---|---|---|
| `status` | `state`: `starting` / `ready` / `busy` / `error` / `stopped` plus `port`, `queueLength`, `engine`, `availableEngines`, `memoryStatus` | `{ kind: "status", status }` |
| any other string | runtime event (job progress, ...) | `{ kind: "event", event }` |
| (not JSON) | log line | `{ kind: "log", stream, line }` |
| process exit | | `{ kind: "exit", code, expected }` |

The tray label follows `state` (`ready`/`busy` = online).

## ai-memory sidecar

Optional. Lookup order: `TARRY_AI_MEMORY_BIN`, `<resources>/binaries/ai-memory-<triple>`, next to
the executable, then PATH. Missing binary => status `unavailable` (event `tarry://memory`), the
app keeps working. It is started on `127.0.0.1:<free port>` with a generated 32-byte bearer token
(keychain slot `ai-memory-token`), data under the app data dir. The CLI flags live in
`ai_memory::build_args` and must be verified against the pinned ai-memory version in phase 2.

## Keychain slots (service `app.tarry.desktop`)

`device-private-key` (Ed25519 seed, Rust only), `ai-memory-token`, `backup-key` (derived from the
recovery key, never the recovery key itself), `engine-key:claude-code`, `engine-key:codex`,
`engine-key:ollama`. The frontend can only write/delete `engine-key:*` and can only learn whether a
secret exists.

## Tauri commands

`secret_set|secret_exists|secret_delete`, `device_public_key|device_has_key|device_sign`,
`recovery_generate|recovery_verify|recovery_commit|recovery_discard|recovery_restore`,
`engines_detect`, `runtime_start|runtime_stop|runtime_restart|runtime_status|runtime_send`,
`memory_start|memory_stop|memory_status`, `platform_info`. TS wrappers: `src/native/bridge.ts`.
