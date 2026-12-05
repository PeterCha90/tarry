# @tarry/a2ui

Platform-agnostic A2UI v0.9 message processor for the Tarry catalog
(`https://tarry.app/catalogs/tarry/v1/catalog.json`, docs/UI-CATALOG.md).
No DOM, no React: usable from the Node runtime, React (PC) and React Native (mobile).

- `validateMessages(msgs, { existing? })` -> `{ ok: true, messages } | { ok: false, errors: [{ path, message }] }`
  (use `formatErrorsForLlm(errors)` for the agent retry prompt; max 2 retries, GUI-3)
- `componentSchemas` (one strict zod schema per component, 93 total), `TarryComponent` types
- `SurfaceStore` (`subscribe` / `getSnapshot` for `useSyncExternalStore`, `process`, `apply`, `setData`)
- `resolveDyn` / `resolvePointer` / `setPointer` (JSON-pointer data model, relative paths inside List templates)
- `classifyAction`, `buildAgentActionPayload` (local vs agent actions, job payload `{action, surfaceId, context}`)
- `catalogJsonSchema()`, `renderUiInputSchema()`, `catalogOutline()` for the MCP `render_ui` tool

## Finding: `@a2ui/web_core@0.17.0` (checked 2026-12-05)

Verdict: **not reused; own implementation.**

- The `v0_9` message/processing code itself is DOM-free, but the package pulls `lit`, `@lit/context`,
  `@preact/signals-core` and `validate-color`, and its `universal/` layer registers custom elements.
  Only subpath imports (`/v0_9`, `/state`) would be DOM-free, and Metro/RN needs extra care for that.
- It depends on **zod 3** (`^3.25.76`); the repo pins zod 4 (needed for `z.toJSONSchema`). Two zod majors
  in one app bundle, and schemas of the two cannot be composed.
- Its catalog model is the A2UI *basic catalog* (different component set and prop names, functions, checks);
  Tarry's catalog is custom, so we would re-implement validation anyway, and it does not give per-prop errors
  suitable for LLM retry, nor the GUI-6 / no-color rules.
- The reducer we need (create/update/updateData/delete -> immutable snapshot) is ~150 lines.

If A2UI v1.0 lands, revisit: wire-format fields used here (`version`, `createSurface`, `updateComponents`,
`updateDataModel`, `deleteSurface`, `{path}` bindings, `{event:{name,context}}` actions) follow web_core's v0.9 schemas.

## Design notes

- Props are exactly those in UI-CATALOG.md; every schema is `.strict()`, so any `color`, `style`, `className`... is
  rejected with a dedicated message. `palette` on charts only selects a token palette kind.
- `Dyn` (literal or `{path}`) only where the catalog says `Dyn` (Text/Heading/Markdown/Code/CodeBlock text,
  KeyValue values, ProgressBar/ProgressRing/Pagination values, List.items, Table rows, chart data).
- Charts (`Sparkline`, `LineChart`, ..., `VegaChart`) require `title` + `summary`; data (literal or bound) max 500 rows.
  `StatTile` / `StatGroup` are KPI text and do not require them.
- Optional-with-default props: `gap`, `align`, `variant`, `level`, `format`, `tone` (renderers choose the default).
- `Image.src`, `Avatar.src`, `Link.url`, `Citation.url`, `LinkPreview.url` must be `https://`.
- Actions: `{ event: { name, context? } }` with the names from UI-CATALOG section 10. Required context keys per
  action are checked (e.g. `todo.toggle` needs `todoId`).
