# @tarry/runtime

Tarry Agent Runtime: Node 24 service on the Core PC (Tauri sidecar).

```
pnpm --filter @tarry/runtime build        # tsc check + esbuild -> dist/tarry-runtime.mjs  (node dist/tarry-runtime.mjs)
pnpm --filter @tarry/runtime build:bun    # also dist/tarry-runtime-bun (single executable, bun build --compile)
pnpm --filter @tarry/runtime test
```

Start: `node tarry-runtime.mjs --config <file>` or write the JSON config to stdin (the host may keep the pipe open;
closing stdin stops the runtime). Config schema: `src/config.ts` (`ConfigSchema`).

stdout = one JSON status line per event (`type`: `booting | ready | state | session | error | revoked | stopped`).
`ready` carries `port`, `mcpPort`, `controlToken`. `session` carries rotated tokens: persist the refresh token.
Exit codes: 0 ok, 1 fatal, 2 config, 3 revoked.

Local HTTP (127.0.0.1, `Authorization: Bearer <controlToken>` or `?token=`):
`GET /health`, `GET /events` (SSE, `data: {runId,seq,event}`; replays the current STATE_SNAPSHOT first),
`POST /control` `{action: switch_engine|reload_config|redetect_engines|shutdown}`.
