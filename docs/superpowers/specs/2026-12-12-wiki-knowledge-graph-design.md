# 보관소 awareness and the wiki knowledge graph (design)

Date: 2026-12-12. Branch: `feat/wiki-knowledge-graph`.

## What the user asked for

1. Tarry cannot see what is in 보관소 (메모, 기록, 저장소). Make it aware of all three.
2. The 기억 screen must stop showing raw ai-memory pages. Instead, everything Tarry knows (remembered
   conversations from ai-memory plus 보관소's memos, journal entries and stored files) is kept the way Andrej
   Karpathy's "LLM wiki" works, understood as a knowledge graph, and the 기억 screen is where the user looks at
   that graph.

## The pattern (Karpathy's LLM wiki, April 2026 gist)

Three layers: immutable **raw sources**, an LLM-maintained **wiki** of interlinked markdown pages with an
`index.md` catalog and an append-only `log.md`, and a **schema** file with the conventions. Three operations:
**ingest** (read a source, write its summary page, update the entity and concept pages it touches, update the
index, log it), **query** (read the index, open the relevant pages), **lint** (find orphans and stale pages).

## How Tarry applies it

| Layer | In Tarry |
| --- | --- |
| Raw sources | `messages` of the `kind='notes'` conversation (메모), `notepad_notes` (기록), `storage_files` (저장소), ai-memory pages (remembered conversations). Never edited by the wiki. |
| Wiki | Markdown files under `<stateDir>/wiki/` on the Core PC (default `~/.tarry/runtime/wiki/`). |
| Schema | `<stateDir>/wiki/SCHEMA.md`, written by the runtime, describing the layout below. |

The wiki stays on the PC, like ai-memory. Clients read it through `agent_jobs`, exactly as the 기억 screen
already did.

### Files

```
wiki/
  SCHEMA.md            conventions (written once, refreshed when the runtime's version of it changes)
  index.md             catalog: every page, one line each, grouped by kind (regenerated after each sync)
  log.md               append-only: "## [2026-12-12 22:10] ingest | memo | <title>" entries
  manifest.json        machine state: per source its fingerprint, page id, topics, how it was ingested; forgotten ids
  sources/memo/<message id>.md
  sources/journal/<note id>.md
  sources/file/<storage file id>.md
  sources/chat/<sha1 of the ai-memory page path, 16 hex>.md
  topics/<slug>.md
```

Node id = path without `.md` (`topics/<slug>`, `sources/<kind>/<key>`); see `packages/shared/src/wiki.ts`.

A page is frontmatter plus markdown:

```
---
id: sources/memo/2b1e…
kind: memo
title: 장보기 목록
updated: 2026-12-12T13:05:00.000Z
source: messages/2b1e…          # where the raw source lives
ingested: llm                    # or "plain" when no engine could read it yet
---
# 장보기 목록

> 주말 장보기에 살 것들을 적은 메모.

(the source text, or its start, capped)

## 관련
- [[topics/이마트|이마트]]
```

A topic page:

```
---
id: topics/이마트
kind: topic
topicKind: place
title: 이마트
updated: …
---
# 이마트

> 주말마다 장을 보는 마트.

## 나온 곳
- [[sources/memo/2b1e…|장보기 목록]]: 주말 장보기 장소
```

Links are `[[id|label]]`. Graph edges are exactly these links (source page to topic page).

### Ingest

`WikiSync` (runtime, background):

1. List sources with a fingerprint (`updated_at` + content length, or a content hash).
2. Compare with `manifest.json`: new or changed sources are ingested; sources that disappeared lose their page.
3. Ingest one source: one `engines.oneShot` call to the engine the user already uses, asking for one line of
   JSON `{"title","summary","topics":[{"name","kind","note"}]}` (at most 6 topics; `kind` is one of person,
   place, org, project, thing, concept). The source text is wrapped as untrusted, sanitized and capped at
   4,000 characters; up to 80 existing topic titles ride along so the model reuses names instead of inventing
   near-duplicates. Then code writes the source page, upserts each topic page (description kept from the first
   note, the mention line added or replaced), regenerates `index.md` and appends to `log.md`.
4. No engine available, or the answer is unusable: the source is ingested "plain" (title from its first line,
   summary from its start, no topics) and marked so a later sync tries again with an engine.
5. Lint at the end of each sync: topic pages with no mentions left are removed.

Pacing: only while no job is running, sequential, a short pause between sources, at most 25 model calls per
pass. A pass runs shortly after start, every 10 minutes, after a chat turn is remembered, and when a
`wiki_graph` job finds the wiki older than a minute (not awaited).

The wiki follows the device's memory switch (`devices.memory_enabled`): off means no ingest, no wiki context,
and the 기억 screen shows its existing "disabled" state. It does not need ai-memory to be running; without
it there are simply no `chat` sources.

File sources: name, type, size and folder always; text content when a plain-text copy exists on the PC
(`<attachmentsDir>/<transferId>/<name>` or `~/Downloads/Tarry/<name>`) and the type is text-like, first
200 KB read, 4,000 characters used. Other files are known by their metadata.

### How the agent uses it

- **Per-turn context.** `wiki.context(userText)` scores pages against the message (title, summary, body) and
  returns the best few non-chat pages with the titles of their linked topics, composed into the prompt as
  `<tarry_wiki untrusted="true">`. ai-memory's own `memory_query` block stays as it is for conversations.
- **Tools** (served over MCP and to Ollama like the others):
  - `search_archive({ query?, kind?, limit? })`: 보관소 items straight from the database (newest first, or
    matching `query`), each with id, kind, title, snippet, date.
  - `read_archive_item({ kind, id })`: the whole memo, journal entry, or file (metadata plus text when readable).
  - `search_wiki({ query, limit? })` and `read_wiki_page({ id })`: the knowledge graph (a page with its links
    and backlinks).
- The system prompt names 보관소 and these tools. The agent still never answers inside the 보관소
  conversation (`assertNotNotes` unchanged).

### Jobs (contract, already in `packages/shared` and `packages/client`)

| Kind | Payload | Result |
| --- | --- | --- |
| `wiki_graph` | `{ limit? }` | `WikiGraph` `{ nodes, edges, stats }` |
| `wiki_page` | `{ id }` | `WikiPage` (node fields, `body`, `links`, `backlinks`). `body` is the page text without frontmatter, title heading, summary quote and the generated link sections, since those arrive as fields; a topic page's body is usually empty. |
| `wiki_search` | `{ query, limit? }` | `{ nodes }` |
| `wiki_delete` | `{ id }` | `{ deleted: id }` |

Failures use the existing codes: `memory_unavailable` (wiki off) and `memory_failed`. The old `memory_*`
kinds keep working for older clients. Migration `20261212000003_wiki_jobs.sql` widens the `agent_jobs.kind`
check; it must be on the hosted database before a client that sends these kinds ships.

"잊기" (`wiki_delete`): a `chat` source also deletes its ai-memory page; a 보관소 source is only left out of
the wiki (the note itself is the user's and stays); a topic is removed and not recreated. Forgotten ids are
kept in `manifest.json`.

`wiki_graph` caps the graph (default 600 nodes: topics by number of mentions, sources newest first) so the job
result stays small.

### The 기억 screen (PC and phone)

- A graph view: nodes coloured by kind (topic, 메모, 기록, 파일, 대화), topic nodes sized by how often they are
  mentioned, pan and zoom, positions from `layoutWikiGraph` (deterministic, in `@tarry/shared`).
- Selecting a node opens the page: title, kind, summary, the markdown body, and its links and backlinks as
  tappable rows that move to that node.
- Search filters or highlights nodes; a list view shows the same pages for anyone who prefers a list.
- Sync state: "정리 중" with the number of sources still to read.
- "잊기" on a page, with the existing confirm dialog.
- Existing offline, disabled, loading and error states stay.

### Privacy and cost, stated plainly

- Ingest sends each new or changed 보관소 item once to the engine the user already uses (Claude Code, Codex or
  Ollama). Nothing goes anywhere else. This is new: before, 보관소 text was never sent to a model.
- Job results (graph, page bodies) pass through `agent_jobs.result` on the server, as memory results already do.

## Testing

- `packages/shared`: slug, payload validation, layout (done with the contract).
- Runtime (vitest): store round trip, ingest with a fake engine (LLM and plain paths), re-ingest on change,
  removal, forget, graph cap, context scoring, each tool against the fake Supabase, the four job kinds.
- PC (vitest + jsdom): the 기억 screen in its states, node selection, forget.
- Mobile (jest): the screen in its states; the graph itself is looked at on the simulator.

## Out of scope

PDF and image understanding for stored files, embeddings, model-written rewrites of topic pages (a topic
description is its first note), editing wiki pages by hand from the app.
