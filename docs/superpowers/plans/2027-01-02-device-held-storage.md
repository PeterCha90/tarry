# 기기가 파일을 쥐는 보관 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 파일은 기기가 쥐고 서버는 48시간만 옮긴다. 다른 기기는 달라고 해서 받는다. 폰 보관 탭은 메모장만, PC 저장소는 세 칸(나와의 채팅, 폴더 트리, 파일)이다.

**Architecture:** 릴레이를 `d1c0e73`의 파일 동작으로 되돌리고, 배포된 적 없는 마이그레이션을 지운다. 다시 보내기의 규칙(누가 쥐었는지, 무엇을 요청할지, 어떻게 응답할지)은 `@tarry/client`의 `restore.ts` 한 곳에 두고 폰과 PC가 함께 쓴다. 화면은 앱마다 따로다.

**Tech Stack:** Cloudflare Worker, R2, Durable Object, Postgres, pgTAP, TypeScript, Tauri 2, React 19, vitest, Expo 58, jest.

**Spec:** `docs/superpowers/specs/2027-01-02-device-held-storage-design.md`

## Global Constraints

- Nothing from the earlier merge was ever deployed: production database, edge functions, relay and released apps are at or before `d1c0e73`. So the migration `20270101000002_storage_retention.sql` is deleted, not reversed by a new migration, and no compatibility with "apps that expect kept files" is needed. Released old apps must keep working against the server.
- Keep untouched: device self-registration, AI on/off, sign out of this device only, single owner per push token, bookmark preview, list reads past 1000 rows.
- Values: 48 hours; wait 20 seconds when opening; bulk request at most 200 per run; chat column 320px, tree column 220px, chat collapsed to start below 1000px window width; folder depth at most 3; all Korean and English strings exactly as written in the spec and in this plan.
- Korean and English UI strings for every new text. No em dashes in any UI text.
- Source comments in English, short, only the reason.
- TDD: write the failing test first. Phone tests run with jest in `apps/mobile`, PC with vitest in `apps/pc`, relay with vitest, database with pgTAP.
- The phone app cannot be tapped by scripts in a simulator. On-screen checks are done by the controller afterwards, not in tasks.
- Documentation and the privacy policy (spec section 7, except the runtime wording) are done by another agent outside this plan. Do not touch `apps/web`, `README.md`, or `docs/*.md`.
- Tasks of one wave share one working tree. `git add <path>` only your own paths. Never `git add -A` or `git stash`. No push.
- Every commit message ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- `pnpm build:packages` and `pnpm --filter @tarry/relay run build` rewrite `dist`. The controller runs them between waves. Only Task 2 may run `pnpm --filter @tarry/shared build` inside a wave; if another task sees a failure to resolve `@tarry/shared`, run it again.
- Between waves the apps do not typecheck (Waves 1 and 2 remove API that later tasks stop using). Only Task 10 requires a clean typecheck.

## Review Focus

1. Two devices answer one request at once. The first closes it; the second changes nothing on the row and does not fail. → Tasks 2, 5, 6
2. A holder's copy is filed under an older transfer id (the row moved on), or is gone, or truncated. It is still found under the old id, and a wrong or short file is never uploaded. → Tasks 2, 4, 5, 6
3. Hundreds of note pictures, maybe on a metered connection, maybe with old requests nobody can answer (released old apps set them). At most 200 new requests per launch, requested ones do not use up the cap, uploads go one at a time. → Tasks 2, 5, 6
4. A second account signs in on the same device. Only files listed for the signed-in account are ever uploaded, a pass stops at sign-out, and the PC cleanup does not delete the first account's protected copies. → Tasks 2, 4, 5
5. A bulk request is answered and a new PC receives hundreds of pictures. They are saved without filling Downloads or sending a notification each. → Tasks 2, 5, 6

## Waves

| Wave | Task | Owns | Tier |
|---|---|---|---|
| 1 | 1 Relay and database back | `apps/relay`, `supabase` | cheap |
| 1 | 2 Client restore API | `packages/client`, `packages/shared` | standard |
| 1 | 3 Picture status in the editor | `packages/notepad-editor` | cheap |
| 1 | 4 Runtime cleanup keeps copies | `apps/runtime` | standard |
| 2 | 5 Phone data layer | `apps/mobile/src/{data,native}` and the call sites it breaks | standard |
| 2 | 6 PC data layer | `apps/pc/src/{data,lib,native}`, `apps/pc/src/i18n`, call sites it breaks | standard |
| 2 | 7 Runtime wording | `apps/runtime` | cheap |
| 3 | 8 Phone screens | `apps/mobile` | standard |
| 3 | 9 PC storage screen | `apps/pc` | standard |
| 4 | 10 Whole-repo gate | nothing (fixes only) | standard |

---

### Task 1: Relay and database back to 48 hours

**Files:**
- Restore from `d1c0e73`: `apps/relay/src/`, `apps/relay/test/`, `apps/relay/wrangler.jsonc`
- Delete: `apps/relay/src/usage.ts`, `apps/relay/test/{backfill,quota,retention}.test.ts`, `supabase/migrations/20270101000002_storage_retention.sql`, `supabase/tests/19_storage_retention.sql`
- Test: `apps/relay/test/files.test.ts`

**Interfaces:**
- Produces: relay routes of `d1c0e73` (`POST /files`, `GET`/`DELETE /files/:id`, `POST /files/:id/ack`). `@tarry/relay/client` keeps `uploadFile(..., { retain: true })` (kept 48 h even after every ack) and still exports `sealedSize(plainBytes: number, chunkSize?: number): number`. `restoreFile`, `missingFiles`, `usage` are gone.

- [ ] **Step 1: Write the failing tests** (append to `apps/relay/test/files.test.ts`; `runCleanup` from `../src/cleanup.js`)

```ts
describe('48 hours for every file', () => {
  it('has no quota, usage, exists or same-id re-upload routes', async () => {
    const p = principal();
    const token = await tokenFor(p);
    expect((await call('/usage', { token })).status).toBe(404);
    expect((await call('/files/exists', { method: 'POST', token })).status).toBe(404);
    expect((await call(`/files/${uuid()}`, { method: 'PUT', token, body: bytes(10) })).status).toBe(404);
  });

  it('expires a retained upload after 48 hours', async () => {
    const p = principal();
    supabase.devices.set(p.userId, [p.deviceId]);
    const res = await call('/files', { token: await tokenFor(p), body: bytes(100), headers: { 'x-tarry-file-name': 'a', 'x-tarry-retain': '1' } });
    const info = (await res.json()) as TransferInfo;
    expect(Date.parse(info.expires_at) - Date.parse(info.created_at)).toBe(48 * 3600 * 1000);
    await runCleanup(env, Date.now() + 48 * 3600 * 1000 + 60_000);
    expect(await listKeys(`${p.userId}/`)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run** `pnpm --filter @tarry/relay test` and see the new tests fail.
- [ ] **Step 3: Restore.** `git checkout d1c0e73 -- apps/relay/src apps/relay/test apps/relay/wrangler.jsonc`, then `git rm` the files listed under Delete. Check `git diff --cached d1c0e73 -- apps/relay` is empty, then put back the one export the apps still need: `sealedSize` in `src/crypto.ts` (body: `git show HEAD:apps/relay/src/crypto.ts`), re-exported by `src/client.ts` as it is at HEAD. Add the tests of Step 1 again.
- [ ] **Step 4: Run** `pnpm --filter @tarry/relay test` and `pnpm --filter @tarry/relay run typecheck`. Expected: PASS. Then `grep -rn "unreferenced_transfers\|QUOTA_BYTES\|BACKFILL_BEFORE" apps/relay supabase` prints nothing. (`supabase test db` runs in Task 10.)
- [ ] **Step 5: Commit** `feat(relay): keep every file 48 hours again`

---

### Task 2: `@tarry/client` restore API

**Files:**
- Create: `packages/client/src/restore.ts`, `packages/client/test/unit/restore.test.ts`
- Delete: `packages/client/src/backfill.ts`, `packages/client/test/unit/backfill.test.ts`
- Modify: `packages/client/src/{storage,notepad,types,errors,messages,index}.ts`, `packages/shared/src/{entities,database.types}.ts`, affected tests in `packages/client/test/` and `packages/shared/src/`

**Interfaces:**
- Consumes: `noteImageRefs`, `noteImageFileId` (`notepad.ts`), `allRows` (`util.ts`), `StorageFile`, `FileTransfer` (`@tarry/shared`).
- Produces:

```ts
// StorageApi (storage.ts)
requestRestore(id: string): Promise<StorageFile>;                       // sets restore_requested_at = now
requestRestores(ids: readonly string[]): Promise<void>;                 // only rows where it is null; 100 ids per query
completeRestore(id: string, transferId: string): Promise<StorageFile | null>; // null: already closed by another device
// NotepadApi (notepad.ts)
pictureFileIds(): Promise<string[]>;   // storage file ids any note shows, lowercase, unique, read past 1000 rows
// restore.ts
export const RESTORE_BULK_LIMIT = 200;
export const RESTORE_WAIT_MS = 20_000;
export interface HeldIndex { get(fileId: string): string | undefined; set(fileId: string, transferId: string): void }
export function heldTransferId(file: StorageFile, has: (transferId: string, file: StorageFile) => boolean | Promise<boolean>, index: HeldIndex): Promise<string | null>;
export function pickBulkRestore(input: { noteFileIds: readonly string[]; files: readonly StorageFile[]; transfers: readonly Pick<FileTransfer, 'id' | 'expires_at'>[]; isHeld(file: StorageFile): Promise<boolean>; now: number; limit?: number }): Promise<string[]>;
export interface RestoreResponderDeps {
  listFiles(): Promise<StorageFile[]>;
  readCopy(file: StorageFile): Promise<Uint8Array | null>;
  upload(file: StorageFile, bytes: Uint8Array): Promise<string>;        // new transfer id
  keepCopy(transferId: string, file: StorageFile, bytes: Uint8Array): Promise<void>;
  complete(id: string, transferId: string): Promise<StorageFile | null>;
  sealedSize(plainBytes: number): number;
}
export function createRestoreResponder(deps: RestoreResponderDeps): { run(): Promise<number>; retry(): void; reset(): void };
export function isRestoreTransfer(t: Pick<FileTransfer, 'id' | 'file_name'>, files: readonly StorageFile[]): boolean;
```

- Removed: `usage()`, `StorageUsage`, `RelayClient.missing/restore/usage` (`remove` stays), `backfillMissingFiles`, `BackfillDeps`, error code `quota_exceeded`, `RETAINED_AFTER_MS`, `isRetainedTransfer`, `database.types.ts` `unreferenced_transfers`. Do not restore `storageFileExpiresAt`.

- [ ] **Step 1: Write the failing tests** (`restore.test.ts`)

```ts
const row = (o = {}) => ({ id: 'f1', transfer_id: 't1', file_name: 'a.jpg', mime_type: 'image/jpeg', size: 3, restore_requested_at: '2027-01-02T00:00:00Z', restored_at: null, ...o }) as StorageFile;
const index = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v) }; };
const deps = (o = {}) => ({
  listFiles: vi.fn(async () => [row()]), readCopy: vi.fn(async () => new Uint8Array([1, 2, 3])),
  upload: vi.fn(async () => 't2'), keepCopy: vi.fn(async () => {}), complete: vi.fn(async () => row({ transfer_id: 't2', restore_requested_at: null })),
  sealedSize: (n: number) => n + 32, ...o,
});

it('remembers the id a copy was held under and finds it after the row moved on', async () => {
  const ix = index();
  expect(await heldTransferId(row(), (id) => id === 't1', ix)).toBe('t1');
  expect(await heldTransferId(row({ transfer_id: 't9' }), (id) => id === 't1', ix)).toBe('t1');
  expect(await heldTransferId(row({ transfer_id: 't9' }), () => false, ix)).toBeNull();
});

it('asks only for note pictures with no copy, no live transfer and no pending request', async () => {
  const files = [row({ id: 'have', transfer_id: 'h', restore_requested_at: null }), row({ id: 'live', transfer_id: 'l', restore_requested_at: null }),
    row({ id: 'asked', transfer_id: 'a' }), row({ id: 'want', transfer_id: 'w', restore_requested_at: null }), row({ id: 'plain', transfer_id: 'p', restore_requested_at: null })];
  const got = await pickBulkRestore({ noteFileIds: ['have', 'live', 'asked', 'want', 'gone'], files, now: Date.parse('2027-01-02T00:00:00Z'),
    transfers: [{ id: 'l', expires_at: '2027-01-03T00:00:00Z' }, { id: 'w', expires_at: '2027-01-01T00:00:00Z' }], isHeld: async (f) => f.id === 'have' });
  expect(got).toEqual(['want']);
});

it('stops at 200, not counting what is already asked for', async () => {
  const files = [...Array(50)].map((_, i) => row({ id: `a${i}` })).concat([...Array(250)].map((_, i) => row({ id: `n${i}`, restore_requested_at: null })));
  const got = await pickBulkRestore({ noteFileIds: files.map((f) => f.id), files, transfers: [], isHeld: async () => false, now: 0 });
  expect(got).toHaveLength(200);
  expect(got[0]).toBe('n0');
});

it('answers a request once', async () => {
  const d = deps();
  const r = createRestoreResponder(d);
  expect(await r.run()).toBe(1);
  expect(d.keepCopy).toHaveBeenCalledWith('t2', expect.anything(), new Uint8Array([1, 2, 3]));
  expect(d.complete).toHaveBeenCalledWith('f1', 't2');
  expect(await r.run()).toBe(0);
  expect(d.upload).toHaveBeenCalledTimes(1);
});

it.each([['no copy', null], ['truncated', new Uint8Array([1])], ['empty', new Uint8Array()]])('uploads nothing for %s', async (_n, copy) => {
  const d = deps({ readCopy: async () => copy });
  expect(await createRestoreResponder(d).run()).toBe(0);
  expect(d.upload).not.toHaveBeenCalled();
});

it('accepts a recorded sealed size, and any non-empty copy when the size is unknown (0)', async () => {
  for (const size of [35, 0]) expect(await createRestoreResponder(deps({ listFiles: async () => [row({ size })] })).run()).toBe(1);
});

it('is not an error when another device closed the request first', async () => {
  const d = deps({ complete: vi.fn(async () => null) });
  const r = createRestoreResponder(d);
  expect(await r.run()).toBe(0);
  await r.run();
  expect(d.upload).toHaveBeenCalledTimes(1);
});

it('tries a failed request again only after retry()', async () => {
  const upload = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('t2');
  const r = createRestoreResponder(deps({ upload }));
  expect(await r.run()).toBe(0);
  expect(await r.run()).toBe(0);
  r.retry();
  expect(await r.run()).toBe(1);
});

it('uploads one file at a time', async () => {
  let now = 0, most = 0;
  const upload = async () => { most = Math.max(most, ++now); await Promise.resolve(); now--; return 't2'; };
  const r = createRestoreResponder(deps({ listFiles: async () => [row(), row({ id: 'f2' })], upload }));
  await Promise.all([r.run(), r.run()]);
  expect(most).toBe(1);
});

it('stops when reset mid-pass (the account changed)', async () => {
  let r: ReturnType<typeof createRestoreResponder>;
  const d = deps({ readCopy: async () => { r.reset(); return new Uint8Array([1, 2, 3]); } });
  r = createRestoreResponder(d);
  expect(await r.run()).toBe(0);
  expect(d.upload).not.toHaveBeenCalled();
});

it('tells a restore upload from a new file', () => {
  const t = { id: 't2', file_name: 'a.jpg' };
  expect(isRestoreTransfer(t, [row({ transfer_id: 't2', restored_at: '2027-01-02T00:00:00Z', restore_requested_at: null })])).toBe(true);
  expect(isRestoreTransfer(t, [row()])).toBe(true); // request still open, same name
  expect(isRestoreTransfer(t, [row({ transfer_id: 't2', restore_requested_at: null })])).toBe(false);
});
```

In `storage.test.ts` (uses `fakeSupabase`, `op`):

```ts
it('completes only a request that is still open', async () => {
  const fake = fakeSupabase(() => ({ data: null }));
  expect(await createStorageApi(makeCtx(fake)).completeRestore('f1', T)).toBeNull();
  expect(op(fake.calls[0]!, 'not')).toEqual(['restore_requested_at', 'is', null]);
});

it('bulk request leaves pending ones alone and goes 100 at a time', async () => {
  const fake = fakeSupabase(() => ({ data: [] }));
  await createStorageApi(makeCtx(fake)).requestRestores([...Array(150)].map((_, i) => `f${i}`));
  expect(fake.calls).toHaveLength(2);
  expect(op(fake.calls[0]!, 'is')).toEqual(['restore_requested_at', null]);
});
```

In `notepad.test.ts`: two rows whose `content` each reference the same `tarry-file:<uuid>` (one in upper case) give one lowercase id.

- [ ] **Step 2: Run** `pnpm --filter @tarry/client test` and see them fail.
- [ ] **Step 3: Implement** the signatures above. Responder: one pass at a time (a call during a pass asks for one more); per file with `restore_requested_at`, key `${id}:${restore_requested_at}` goes into `answered` after `complete` resolved (row or null) and into `failed` on a throw; order is readCopy, size check, upload, keepCopy, complete; check the abort signal after every await; `run` counts non-null completions. Size check: length > 0 and (`file.size === 0` or `length === file.size` or `sealedSize(length) === file.size`). `pickBulkRestore` keeps the order of `noteFileIds`; live = `Date.parse(expires_at) > now`. `pictureFileIds` selects `id, content` with `.like('content', '%tarry-file:%')` through `allRows`. Remove the items under Removed and fix the tests that used them.
- [ ] **Step 4: Run** `pnpm --filter @tarry/shared build && pnpm --filter @tarry/shared test && pnpm --filter @tarry/client test` and `typecheck` for both. Expected: PASS.
- [ ] **Step 5: Commit** `feat(client): ask devices to send files again; drop quota and backfill`

---

### Task 3: Picture status text in the notepad editor

**Files:**
- Modify: `packages/notepad-editor/src/{bridge,extensions}.ts`, `packages/notepad-editor/src/web/main.ts`
- Test: `packages/notepad-editor/test/image.test.ts`

**Interfaces:**
- Produces: `EditorLabels` (`bridge.ts`) gains `pictureLoading?: string; pictureMissing?: string`. `CreateExtensionsOptions` gains `pictureStatus?: () => { loading?: string; missing?: string }`. A picture with no bytes draws its name and, under it, the text of its state (`data-state` `loading` or `missing`). Without the option it looks as today (the PC).

- [ ] **Step 1: Write the failing test** following the file's existing setup: create the editor with `pictureStatus: () => ({ loading: 'WAIT', missing: 'NONE' })` and a `resolveImage` whose promise the test settles. Assert `decodeURIComponent(img.src)` contains the alt and `WAIT` while `img.dataset.state === 'loading'`, then contains `NONE` and not `WAIT` after resolving `null`.
- [ ] **Step 2: Run** `pnpm --filter @tarry/notepad-editor test`, expect FAIL.
- [ ] **Step 3: Implement.** `placeholderImage(name: string, status?: string)`: SVG 300 wide, 72 high with a status line (13px, same grey, escaped like the name), 260x56 without. `web/main.ts` passes `() => ({ loading: labels.pictureLoading, missing: labels.pictureMissing })`.
- [ ] **Step 4: Run** test and `typecheck`, expect PASS.
- [ ] **Step 5: Commit** `feat(notepad-editor): say what a missing picture is waiting for`

---

### Task 4: The runtime's 30-day cleanup keeps storage copies

**Files:**
- Modify: `apps/runtime/src/attachments.ts`, `apps/runtime/src/runtime.ts` (line with `pruneAttachments(`)
- Test: `apps/runtime/test/attachments.test.ts`

**Interfaces:**
- Produces: `protectedTransferIds(sb: Sb, userId: string): Promise<Set<string>>` (the user's `storage_files.transfer_id` and the `attachment_transfer_ids` of messages in the `kind='notes'` conversation, every page past 1000 rows; rejects on any error) and `pruneAttachments(dir, olderThanMs?, now?, keep?: ReadonlySet<string>)`. A kept folder gets an empty `.keep` file and any folder holding `.keep` is never removed, so a copy survives its row moving to a new id and another account signing in. (`.keep` is a dotfile: `attachment_read` and `findFile` already skip it.)

- [ ] **Step 1: Write the failing tests** (helpers `put`, `tmp`, `A`, `B` exist; `FakeSupabase` from `./helpers/fake-supabase.js`)

```ts
it('keeps protected copies, also after their row is gone', async () => {
  const dir = tmp();
  put(dir, A, 'photo.jpg');
  put(dir, B, 'chat.txt');
  const now = Date.now();
  const old = new Date(now - 31 * 86_400_000);
  const age = () => [A, B].forEach((id) => existsSync(join(dir, id)) && utimesSync(join(dir, id), old, old));
  age();
  expect(await pruneAttachments(dir, ATTACHMENT_KEEP_MS, now, new Set([A]))).toBe(1);
  expect(existsSync(join(dir, A, '.keep'))).toBe(true);
  age();
  expect(await pruneAttachments(dir, ATTACHMENT_KEEP_MS, now, new Set())).toBe(0);
  expect(existsSync(join(dir, A, 'photo.jpg'))).toBe(true);
});
```

Plus two for `protectedTransferIds`: seeded `storage_files` (1001 rows), one notes conversation message with `attachment_transfer_ids: [B]` and one chat message with another id give exactly the 1001 storage ids plus `B`; a query error rejects.

- [ ] **Step 2: Run** `pnpm --filter @tarry/runtime test attachments`, expect FAIL.
- [ ] **Step 3: Implement.** In `runtime.ts`: `void protectedTransferIds(...).then((keep) => pruneAttachments(dir, undefined, undefined, keep))` with the existing `log.warn`. A failed lookup prunes nothing.
- [ ] **Step 4: Run** the runtime tests and `typecheck`, expect PASS.
- [ ] **Step 5: Commit** `fix(runtime): never clean up copies of stored files and note pictures`

---

### Task 5: Phone data layer

**Files:**
- Create: `apps/mobile/src/native/restore.ts`, `apps/mobile/src/native/restore.test.ts`
- Delete: `apps/mobile/src/native/backfill.ts`, `backfill.test.ts`
- Modify: `apps/mobile/src/data/{clientPorts,ports,mock}.ts`, `apps/mobile/src/native/{fileTransfer,ClientEffects,openAttachment}.ts(x)`, and only the lines that used removed members in `app/(tabs)/settings.tsx` (the usage row and `useStorageUsage`) and `features/storage/StorageView.tsx` (`notFound`)
- Test: `data/clientPorts.test.ts`, `data/mock.test.ts`, `native/ClientEffects.test.tsx`, `screens.test.tsx` (drop the usage tests near line 869), `storage.test.tsx` (drop the `notFound` test near line 376)

**Interfaces:**
- Consumes (`@tarry/client`): `createRestoreResponder(deps)` -> `{ run, retry, reset }`, `pickBulkRestore`, `heldTransferId`, `HeldIndex`, `isRestoreTransfer`, `client.storage.{listFiles, requestRestore, requestRestores, completeRestore}`, `client.notepad.pictureFileIds()`, `client.files.{send, listTransfers}`. `sealedSize` from `@tarry/relay/client`.
- Produces (mobile `StoragePort`; `usage` and `StorageState.notFound` removed):

```ts
requestRestore(id: string): Promise<Result>;
syncRestores(options?: { retry?: boolean }): Promise<void>;  // answers pending requests
heldCopyUri(file: StorageFile): Promise<string | null>;      // also under an older transfer id
```

- `native/restore.ts`: `findLocalCopy(file, received)` (moved from `backfill.ts` unchanged), `createHeldIndex(file?: { read(): string | null; write(s: string): void }): HeldIndex` (default `Documents/tarry-held.json`; unreadable content is an empty index; jest mocks `expo-file-system` with empty classes, so tests inject).
- `receiveTransfer(raw, transfer, getFileKey, options?: { quiet?: boolean })`: quiet shows no progress or done banner.
- `shouldAutoReceive(t: Pick<FileTransfer, 'file_name' | 'mime_type'>)` is `isDocOrImage` again.

- [ ] **Step 1: Write the failing tests** (in `clientPorts.test.ts`, using its `createClientPorts` harness with a fake relay; mock `@/native/fileTransfer` so that `listReceivedFiles`, `readLocalFile` and `writeReceivedFile` work on an in-memory list):
  - `answers a pending request after registration`: row `{ transfer_id: T1, size: 3, restore_requested_at }` and a received file `T1.slice(0,8) + '-a.jpg'` of 3 bytes: `relay.upload` called once with `retain: true`, the copy is written under the new id, `completeRestore` called; a second `syncRestores()` uploads nothing.
  - `does not upload a copy that only shares the prefix or size`: received files with another 8-character prefix (size 3) and the right prefix with size 2: no upload.
  - `never answers for the previous account`: sign out while `readLocalFile` is pending, sign in as another user whose `listFiles` is empty: `relay.upload` not called.
  - `asks for missing note pictures once per launch, after registration`: `pictureFileIds` returns 201 ids with no copies and no transfers: `requestRestores` called once with 200; calling registration again does not call it.
  - `a copy under an older id is still a copy`: after `syncRestores`, change the row's `transfer_id`: `heldCopyUri(row)` returns the old uri.

In `native/ClientEffects.test.tsx`:

```ts
it('fetches pictures and documents by itself again', () => {
  expect(shouldAutoReceive({ file_name: 'a.png', mime_type: 'image/png' })).toBe(true);
  expect(shouldAutoReceive({ file_name: 'a.zip', mime_type: 'application/zip' })).toBe(false);
});
```

and: going to the front calls `ports.storage.syncRestores({ retry: true })`; a pending transfer for which `isRestoreTransfer` is true is received with `{ quiet: true }`.

- [ ] **Step 2: Run** `pnpm --filter ./apps/mobile test -- clientPorts ClientEffects`, expect FAIL.
- [ ] **Step 3: Implement.** In `clientPorts.ts` replace backfill, `notFoundStore` and `recheckNotFound` with one responder (`readCopy` via `heldTransferId` + `findLocalCopy` over `listReceivedFiles()`; `upload` via `client.files.send` with `retain: true`; `keepCopy` via `writeReceivedFile`). `onRegistered`: `syncRestores()`, then the bulk request (a `Set` of user ids done this launch; `pickBulkRestore` then `requestRestores`). While registered, subscribe `storageFilesQ` (it must stay observed although no screen shows it) and run `syncRestores()` on each new data. Account reset calls `responder.reset()`. Uploads keep `retain: true`; remove the quota message, and `missing`, `restore`, `usage` from `createRelayFiles`. In `ClientEffects`: AppState `active` calls `syncRestores({ retry: true })`; the sweep skips nothing for being retained and passes `quiet` for restore transfers (`client.storage.listFiles()` once per batch). `git checkout d1c0e73 -- apps/mobile/src/native/openAttachment.ts` after reading `git diff d1c0e73 HEAD` on it to confirm only kept-file handling differs. Do not delete i18n keys (Task 8).
- [ ] **Step 4: Run** `pnpm --filter ./apps/mobile test`, expect PASS.
- [ ] **Step 5: Commit** `feat(mobile): send files back to other devices and ask for missing note pictures`

---

### Task 6: PC data layer

**Files:**
- Delete: `apps/pc/src/data/live/backfill.ts`, `backfill.test.ts`
- Modify: `apps/pc/src/data/live/{services,liveClient,relay}.ts`, `data/ports.ts`, `data/mock/client.ts`, `data/hooks.ts`, `lib/attachmentLocal.ts`, `screens/notepad/noteImages.ts`, `screens/storage/FilePreview.tsx`, `i18n/{ko,en}.ts`, and only the lines that used removed members in `screens/settings/GeneralSection.tsx` (usage line), `screens/storage/{StorageTiles,StorageView}.tsx` (`notFound`, quota), `screens/notepad/NotePane.tsx` (quota)
- Test: `data/live/{attachmentCopies,liveClient,relay}.test.ts`, `data/mock/{client,storage}.test.ts`, `screens/notepad/noteImages.test.ts`, `screens/storage/StorageView.test.tsx`, `screens/settings/ai.test.tsx` (drop the usage tests near line 133)

**Interfaces:**
- Consumes (`@tarry/client`): `createRestoreResponder`, `pickBulkRestore`, `heldTransferId`, `HeldIndex`, `isRestoreTransfer`, `RESTORE_WAIT_MS`, `storage.{requestRestore, requestRestores, completeRestore}`, `notepad.pictureFileIds()`. `sealedSize` from `@tarry/relay/client`. `native.readAttachment`, `native.saveAttachment`, `attachment_name` (`native/bridge.ts`).
- Produces:
  - `fetchAttachment(a: AttachmentRef, options?: { restore?: boolean }): Promise<{ bytes: Uint8Array; name: string }>`. With `restore`, a storage file with no copy and no live transfer is requested and awaited 20 s. Thumbnails never pass it.
  - `StorageState.fetching: readonly string[]` (ids of storage files with a pending request) replaces `notFound`; `StoragePort.usage` removed.
  - `Services.requestMissingPictures(): Promise<number>` (once per user per app run), `answerRestoreRequests()` unchanged in name. `incomingFileAction` and `isCoreHere` removed.
  - i18n `storage.fetching` ko `다른 기기에서 가져오는 중` / en `Getting from another device`; `storage.restoreLater` ko `파일이 있는 기기에서 태리를 열면 가져와요` / en `Open Tarry on the device that has this file`.

- [ ] **Step 1: Write the failing tests.** In `attachmentCopies.test.ts` (keep the existing three restore tests, adding `sealedSize` size `3` to the rows; replace the `incomingFileAction` block):

```ts
it('saves a restore upload without Downloads or a notification', async () => {
  // one transfer T1 targeting 'dev'; listFiles returns a row { transfer_id: T1, restored_at: '2027-01-02T00:00:00Z' }
  await services.sweepIncomingFiles();
  expect(native.saveAttachment).toHaveBeenCalled();
  expect(native.saveDownload).not.toHaveBeenCalled();
  expect(native.notify).not.toHaveBeenCalled();
});
it('downloads and announces any other file', async () => {
  // same, listFiles returns []
  expect(native.saveDownload).toHaveBeenCalledTimes(1);
});
it('asks for missing note pictures once, 200 at most', async () => {
  // pictureFileIds: 201 ids, listFiles: matching rows, listTransfers: [], no local copies
  expect(await services.requestMissingPictures()).toBe(200);
  expect(await services.requestMissingPictures()).toBe(0);
  expect(requestRestores).toHaveBeenCalledTimes(1);
});
```

In `liveClient.test.ts`, with its existing fake setup:
  - `keeps a fetched copy`: `fetchAttachment` from the relay calls `saveAttachment(a.id, name, bytes)`.
  - `asks for a storage file only on an explicit open`: expired transfer, no copy: without options no `requestRestore`; with `{ restore: true }` one request, and when the row's `transfer_id` changes to `T2` within 20 s the bytes of `T2` come back and are saved under `T2`; when it does not, rejects with `파일이 있는 기기에서 태리를 열면 가져와요` (fake timers, 20_000).
  - `reads a copy kept under an older id`: copy under `T1`, row now `T9`: returns the bytes and saves them under `T9`.

- [ ] **Step 2: Run** `pnpm --filter ./apps/pc test -- attachmentCopies liveClient`, expect FAIL.
- [ ] **Step 3: Implement.** Services: build the responder from `native` and `sdk` (`retain: true` on upload, `onRestored` when `run()` > 0), `retry()` in `onSubscribed`, `reset()` in `stop()`; `start` also calls `requestMissingPictures`. Held index in `localStorage` key `tarry.pc.heldCopies`. The sweep downloads everything; quiet (no Downloads, no notify) when `isRestoreTransfer`. `fetchAttachment`: local copy, held older copy (save it under the current id), relay then `saveAttachment` (a save failure does not fail the fetch), then restore if asked. `lib/attachmentLocal.ts`: `useAttachmentDownload` passes `restore: true`, `lookup` does not; `FilePreview` and `noteImages` (`fetchRow`) pass it. Tile: `fetching.includes(entry.id) && !local` shows `storage.fetching`, takes the place of the not-found state. Remove quota and usage; drop the i18n keys `storage.usage`, `storage.notFound`, `storage.quotaExceeded`.
- [ ] **Step 4: Run** `pnpm --filter ./apps/pc test`, expect PASS.
- [ ] **Step 5: Commit** `feat(pc): keep fetched copies and ask other devices for missing files`

---

### Task 7: The runtime says "PC의 저장소"

**Files:**
- Modify: `apps/runtime/src/{i18n.ts,tools/storage.ts,engines/prompt.ts,gov/playbook.ts}`
- Test: `apps/runtime/test/storageTool.test.ts`

**Interfaces:**
- Produces: `save_to_storage`'s result JSON has `where`: ko `PC의 저장소`, en `storage on your PC` (`rt(lang, 'storageWhere')`).

- [ ] **Step 1: Write the failing test:** the successful result in `describe('save_to_storage')` parses to `where: 'PC의 저장소'`.
- [ ] **Step 2: Run** `pnpm --filter @tarry/runtime test storageTool`, expect FAIL.
- [ ] **Step 3: Implement.** Add the key and field. In `prompt.ts` (the `save_to_storage` line, both languages) tell the assistant to say it saved the file to "PC의 저장소" / "storage on your PC". In `playbook.ts` step 11 (both languages) the reply says the same with name and folder. The tool description's "사용자의 모든 기기에서 보인다" becomes "사용자의 PC 저장소에서 보인다".
- [ ] **Step 4: Run** the runtime tests and `typecheck` (update any prompt snapshot), expect PASS.
- [ ] **Step 5: Commit** `feat(runtime): say saved files are in the PC's storage`

---

### Task 8: Phone screens

**Files:**
- Create: `apps/mobile/src/features/storage/restoreWait.ts`, `restoreWait.test.ts` (both from `d1c0e73`, comment without "Core PC")
- Modify: `app/(tabs)/archive.tsx`, `features/notepad/{noteImages.ts,useNoteImages.ts,NotepadEditor.tsx}`, `features/storage/StorageView.tsx`, `i18n/{ko,en}.ts` (all under `apps/mobile/src`)
- Test: `archive.test.tsx`, `features/notepad/noteImages.test.ts`, `storage.test.tsx`, `tabs.test.tsx`, `theme/titleFont.test.ts`

**Interfaces:**
- Consumes: `ports.storage.requestRestore(id)`, `ports.storage.heldCopyUri(file)`; `EditorLabels.pictureLoading` / `pictureMissing`; `waitForRestore(store, fileId, staleTransferId, timeoutMs?)` -> `{ result: Promise<string | null>; cancel }`.
- Produces: `NoteImageDeps` gains `requestRestore(fileId: string): Promise<unknown>`, `held(file: StorageFile): Promise<string | null>`, `restoreMs?: number`.

Strings: `tabs.archive` and `archive.title` ko `메모장` / en `Notepad`; `notepad.pictureLoading` `다른 기기에서 가져오는 중이에요` / `Getting this from another device`; `notepad.pictureMissing` `이 사진이 있는 기기에서 태리를 열면 가져와요` / `Open Tarry on the device that has this picture`. Hidden storage screen: `storage.helpLine1` `올린 파일은 서버에 48시간만 머물러요. 그동안은 어느 기기에서든 바로 받을 수 있어요.` / `An uploaded file stays on the server for 48 hours. Until then every device can fetch it right away.`; `helpLine2` `48시간이 지난 파일을 열면 사본이 있는 기기가 다시 올려 줘요.` / `Open a file after 48 hours and a device that has a copy uploads it again.`; restore `restoreAsked` `다른 기기에서 파일을 가져오고 있어요` / `Getting the file from another device`, `restoreLater` `파일이 있는 기기에서 태리를 열면 가져와요` / `Open Tarry on the device that has this file`. Delete `storage.usage`, `storage.quotaExceeded`, `storage.notFound`.

- [ ] **Step 1: Write the failing tests.** `archive.test.tsx`:

```ts
it('shows only the notepad', async () => {
  await renderScreen(<ArchiveTab />);
  expect(screen.getByText('메모장')).toBeTruthy();
  expect(screen.getByTestId('notepad-view')).toBeTruthy();
  expect(screen.queryByTestId('archive-tab-storage')).toBeNull();
  expect(screen.queryByTestId('archive-tab-notepad')).toBeNull();
});
```

`noteImages.test.ts` (`setup`, `row`, `ref`, `ID` exist; give `setup` defaults `requestRestore: jest.fn()`, `held: async () => null`):
  - `held copy is used without asking`: `held` returns `file:///old.jpg`: `locate` not called.
  - `asks when the server no longer has it and waits for the new upload`: `locate` calls `onExpired` and returns null once; after `store.set` changes `transfer_id`, resolves to the data URL; `requestRestore` called with `ID` once.
  - `gives up after 20 s`: fake timers, no change: `resolve(ref, 20_000)` is null after 20_000.
  - `an export does not ask`: `resolve(ref)` (no `arriveMs`) never calls `requestRestore`.

`storage.test.tsx`: move the tab-switching tests to render `StorageView` (or drop the ones that only tested the switch), and bring back the restore-on-tap tests from `git show d1c0e73:apps/mobile/src/storage.test.tsx`, without "Core".

- [ ] **Step 2: Run** `pnpm --filter ./apps/mobile test -- archive noteImages storage`, expect FAIL.
- [ ] **Step 3: Implement.** `archive.tsx`: `const SHOW_STORAGE: boolean = false;` hides the `Segmented` and keeps the storage branch in the code. Resolver order: row, `held`, `locate`; on `onExpired` with `arriveMs > 0` request, `waitForRestore`, `locate` the new transfer; cancel on `dispose`. `NotepadEditor` adds the two labels. `StorageView`: restore the `restoreAndOpen` flow of `d1c0e73` for storage entries and remove the not-found texts. If `titleFont.test.ts` fails, run `python3 scripts/build-title-font.py` and commit its output.
- [ ] **Step 4: Run** `pnpm --filter ./apps/mobile test`, expect PASS.
- [ ] **Step 5: Commit** `feat(mobile): the archive tab is the notepad; say where a missing picture comes from`

---

### Task 9: PC storage screen with three columns

**Files:**
- Create: `apps/pc/src/screens/storage/{SelfChat,FolderTree}.tsx`, `SelfChat.test.tsx`, `FolderTree.test.tsx`
- Modify: `screens/storage/{StorageScreen,StorageView}.tsx`, `styles/app.css`, `i18n/{ko,en}.ts` (all under `apps/pc/src`)
- Test: `screens/storage/StorageView.test.tsx`, `app/app-routes.test.tsx`, `styles/titleFont.test.ts`

**Interfaces:**
- Consumes: `folderTree(folders): { folder, depth }[]`, `MEMOS`, `StorageLocation`, `memoFileItems` (`storageLogic.ts`); `useConversations().notes`, `useChat(id)` (`send`, `deleteMessage`, `editMessage`); `client.chat.{uploadAttachment, discardAttachment, deleteAttachment, hideAttachment}`; `Composer` (`placeholder`, `onSend`, `onUpload`, `onDiscard`, `dropTarget`, `draftKey`; no `slashCatalog`), `MessageList` (`messages`, `agentName`, `onEdit`, `onDeleteNote`, `onDeleteFile`, `onHideFile`); `usePersistentFlag`.
- Produces: `FolderTree({ folders, location, hasMemos, onSelect }: { folders: readonly StorageFolder[]; location: StorageLocation; hasMemos: boolean; onSelect(to: StorageLocation): void })`. `SelfChat({ onCollapse }: { onCollapse(): void })`. `StorageView` takes `location` and `onLocation` as props (state moves to `StorageScreen`).

Strings (ko / en): `nav.storage` `저장소` / `Storage`; `nav.notepad` stays `메모장` / `Notepad`; `storage.selfChat` `나와의 채팅` / `Chat with myself`; `storage.selfPlaceholder` `나에게 메모 남기기` / `Write a note to myself`; `storage.selfEmpty` `나에게 남기는 메모` / `Notes to myself`; `storage.selfCollapse` `나와의 채팅 접기` / `Hide chat with myself`; `storage.selfExpand` `나와의 채팅 펼치기` / `Show chat with myself`; `storage.all` `전체` / `All`; `storage.tree` `폴더 목록` / `Folders`; `storage.expandFolder` `{{name}} 펼치기` / `Expand {{name}}`; `storage.collapseFolder` `{{name}} 접기` / `Collapse {{name}}`. In the PC `storage.*` strings replace 보관소 with 저장소 and `the Archive` with `Storage`. Help: `helpTitle` `저장소는 이렇게 동작해요` / `How storage works`; `helpLine1` `올린 파일은 서버에 48시간만 머물러요. 그동안은 어느 기기에서든 바로 받을 수 있어요.` / `An uploaded file stays on the server for 48 hours. Until then every device can fetch it right away.`; `helpLine2` `48시간이 지난 파일을 열면 사본이 있는 기기가 다시 올려 줘요.` / `Open a file after 48 hours and a device that has a copy uploads it again.`; `helpLine3` `저장소에서 지워도 이미 기기에 내려받은 사본은 그대로 남아요.` / `Deleting from Storage leaves copies already downloaded to a device.`

- [ ] **Step 1: Write the failing tests** (`openStorage`, `enter`, `fileNames` exist in `StorageView.test.tsx`; extract or copy them). `SelfChat.test.tsx`:
  - `sends a note and shows it, with AI off` (`core` off in `renderWithProviders`): type `우유 사기` in the box with placeholder `나에게 메모 남기기`, press Enter; the text appears in the region named `나와의 채팅`; no agent message follows.
  - `an empty chat says 나에게 남기는 메모`.
  - `attaching a file lists it under 메모에 올린 파일`, and moving it there into `여행` keeps working (existing move test rewritten through the chat).
  - `deletes a message`.
  - `collapses from its header and starts collapsed below 1000px`: `window.innerWidth = 999` before render: no textbox, a button `나와의 채팅 펼치기`; at 1200 it is open.
  - `a file dropped on the chat goes to the message box, not to the folder`: `storage.upload` not called.

`FolderTree.test.tsx`:
  - `lists 전체, 메모에 올린 파일, then folders indented by depth` (demo data: `문서`, `사진`, `여행`, `도쿄 2026` under `여행`, `영수증` under it).
  - `collapsing 여행 hides 도쿄 2026 and 영수증; expanding brings them back`.
  - `choosing a folder shows its files on the right`: click `도쿄 2026`: `fileNames()` is `['항공권.pdf', '숙소 사진.png']`, the item has `aria-current="true"`, the breadcrumb reads `저장소여행도쿄 2026`.

`app-routes.test.tsx`: expect `저장소` wherever it expects `보관소`.

- [ ] **Step 2: Run** `pnpm --filter ./apps/pc test -- SelfChat FolderTree`, expect FAIL.
- [ ] **Step 3: Implement.** `StorageScreen`: grid `320px 220px 1fr` (chat, tree, files) under the page header; collapsed drops the first column and shows the expand button. Chat flag key `tarry.pc.selfChatCollapsed`; below 1000px at mount it starts collapsed whatever was saved. File drop target of `StorageView` is the files column (update the test's `page()` helper); the Composer's is the chat column. Until `notes` is known the chat column shows a spinner. Send failures toast `chat.sendFailed`. Tree items are buttons; drag-and-drop onto tree items is not added. If `titleFont.test.ts` fails, run `python3 scripts/build-title-font.py --web-only`.
- [ ] **Step 4: Run** `pnpm --filter ./apps/pc test` and `pnpm --filter ./apps/pc typecheck`, expect PASS.
- [ ] **Step 5: Commit** `feat(pc): storage with a note-to-self chat and a folder tree`

---

### Task 10: Whole-repo gate

**Files:** only fixes for what the commands below report.

**Interfaces:** Consumes: all earlier tasks, committed.

- [ ] **Step 1:** `pnpm build:packages && pnpm --filter @tarry/relay run build && pnpm typecheck`. Expected: no errors.
- [ ] **Step 2:** `pnpm -r --no-bail --workspace-concurrency=1 test`. Expected: all pass.
- [ ] **Step 3:** `pnpm --filter ./apps/pc run test:rust`. Expected: PASS.
- [ ] **Step 4:** `supabase test db` on a local database reset to the current migrations (`supabase db reset` first, so the deleted migration is gone). If no local stack is running, report that to the controller instead of starting one.
- [ ] **Step 5:** `grep -rnE "backfillMissingFiles|isRetainedTransfer|quota_exceeded|unreferenced_transfers|QUOTA_BYTES|storage\.usage" apps/*/src packages/*/src supabase` prints nothing.
- [ ] **Step 6: Commit** any fixes as `chore: pass the whole-repo gate`.

---

## Amendment A: files of the note-to-self chat live in the "개인 메모" folder

Owner decision, 2027-01-02 (after the plan was written). It replaces the "메모에 올린 파일" item of spec section 6
and everything the plan says about `MEMOS`, `memoFileItems` and `storage.fromMemos`. Where this file and a task brief
disagree, this file wins.

### Why

A file attached in the note-to-self chat had no `storage_files` row, so after 48 hours another PC could not ask for
it. Now every such file gets a row in a real storage folder and is an original like any other stored file: any device
can ask for it again, and the help line "48시간이 지난 파일을 열면 사본이 있는 기기가 다시 올려 줘요" is true for it.

### Rules

1. **Column.** `storage_files.origin_transfer_id uuid null`: the transfer id the row was created with. It never
   changes, while `transfer_id` moves on every re-send. Migration `20270102000002_storage_origin.sql` (additive,
   nullable, so released apps are unaffected; their rows have null). `addFile` of `@tarry/client` sets it to the
   `transferId` it is given.
2. **Finding the row of a chat file.** `storageFileOf(transferId, files)` (`@tarry/client`): the row whose
   `transfer_id` or `origin_transfer_id` equals the attachment's id; undefined when none.
3. **The folder.** A top-level storage folder named `개인 메모` (English UI: `Personal notes`), PC i18n key
   `storage.personalFolder`. To find it: the folder id this PC saved for this user (local storage) if that folder
   still exists; else the oldest top-level folder named `개인 메모` or `Personal notes`; else create it with the name
   of the current language and save its id. It is an ordinary folder: it can be renamed, and files can be moved out.
4. **Filing at send.** When a note with attachments is sent in the note-to-self chat on the PC, each attachment that
   has no row (rule 2) gets one in that folder, with the attachment's id as `transferId`. A failure to file never
   fails the send. A unique-violation on insert means another PC filed it first: ignore it.
5. **Catch-up, once per launch and user.** After the note-to-self messages and the storage files have loaded, every
   attachment with no row of which this PC holds a copy is filed the same way. (Covers a failed filing and files
   attached before this change.) Not repeated while the app stays open.
6. **Opening.** When a chat attachment has a row, the PC opens it through the stored-file path (local copy, then the
   relay, then a re-send request and the 20 second wait), not through the plain chat path. Without a row the old
   behaviour stays.
7. **Deleting in the chat** (a file or its whole message): the row is deleted too when it is still in the 개인 메모
   folder. A row the user moved to another folder stays (they filed it on purpose).
8. **Deleting in storage**: deleting a row also removes the matching attachment (by rule 2) from its note-to-self
   message, so that the chat does not keep a dead file and catch-up does not bring it back.
9. **Kept copies.** The PC writes the `.keep` marker for these copies like for any stored file. Lookups of a local
   copy try `transfer_id`, then `origin_transfer_id`, then the held index.
10. **Tree and files.** The tree is "전체" and then the folders; there is no "메모에 올린 파일" item. `MEMOS`,
    `memoFileItems`, the `storage.fromMemos` string and the move-out-of-memos action go away. The existing chat
    action that moves a file out of a note into storage (`hideAttachment`) stays as it is.
11. The phone does nothing new here (it has no note-to-self chat and shows no storage files). It still answers a
    re-send request for any row it holds a copy of.

### Who does what

- Task 1b (new, `supabase/`): the migration and a pgTAP test (`24_storage_origin.sql`): the column exists, is
  nullable, an owner can insert and read it, another user cannot.
- Task 2 (fix round): `StorageFile.origin_transfer_id`, `addFile` sets it, `storageFileOf`, `heldTransferId` also
  tries `origin_transfer_id`.
- Task 6 (PC data layer): rules 3 to 9 (`storage.personalFolder` key in both languages belongs to Task 6).
- Task 7 (runtime): `protectedTransferIds` also protects `origin_transfer_id`.
- Task 9 (PC screens): rule 10; its tests "attaching a file lists it under 메모에 올린 파일" and the tree-order test
  become "attaching a file in the chat lists it in the 개인 메모 folder" and "lists 전체, then folders indented by
  depth".

### Known limit

A released PC (0.1.21) that deletes a stored file does not remove it from the note (rule 8). A new PC holding a copy
may then file it again at its next launch. It goes away once every PC has updated.

---

## Amendment B: the PC storage screen has two tabs, 개인 메모 first and 메모장 to its right

Owner decision, 2027-01-02 (answer to a direct question, after amendment A). It changes spec section 6 and the plan's
Task 9. Where this file and a task brief disagree, this file wins.

### Rules

1. **Side menu.** The `메모장` item is removed. `저장소` (`Storage`) stays where it is. (The item now labelled
   `보관소` is renamed to `저장소`, as the plan already says.)
2. **Tabs.** Under the page header of the storage screen there are two tabs, in this order:
   `개인 메모` (`Personal notes`) and `메모장` (`Notepad`). They reuse the strings `storage.personalFolder` and
   `nav.notepad`; no new wording.
3. **개인 메모 tab (shown first, every time the screen is opened from the menu).** The three columns of spec
   section 6: note-to-self chat (320px), folder tree (220px), files. The tree is "전체", then the 개인 메모 folder,
   then the other folders in their usual order. The tab opens with the 개인 메모 folder selected. If that folder
   does not exist yet it is created when the tab first opens (find-or-create of amendment A rule 3); if creating it
   fails the tab opens on "전체" and says nothing.
4. **메모장 tab.** The notepad screen as it is today, without its own page header.
5. **Address.** The tab is in the address: `/storage` is the 개인 메모 tab, `/storage?tab=notepad` the 메모장 tab.
   `/notepad` (and anything that links to it: search hits, deep links, the remembered last screen) redirects to
   `/storage?tab=notepad`, keeping any other query or state it carried.
6. **Switching tabs** behaves like leaving and entering the old screens: the notepad saves what it saves today when
   it is left; the chat draft is kept by its draft key.
7. Tabs are a proper tab list for keyboard and screen readers (roles `tablist`/`tab`/`tabpanel`, arrow keys move
   between tabs), in the app's existing tab or segmented style if it has one.
8. The phone is unchanged: its tab shows the notepad only.

### Who does what (Wave 3, in parallel)

- **Task 9a (shell):** `app/AppShell.tsx` (menu), `app/App.tsx` (routes, redirect), `screens/storage/StorageScreen.tsx`
  (header, tabs, which panel), `screens/notepad/NotepadScreen.tsx` (usable without its header). It renders
  `<StorageBoard />` from `screens/storage/StorageBoard.tsx`, which Task 9b creates; 9a's tests mock that module.
  9a adds no i18n keys.
- **Task 9b (the 개인 메모 tab):** creates `screens/storage/StorageBoard.tsx` (the three columns, exported as
  `StorageBoard`, no props), `SelfChat.tsx`, `FolderTree.tsx`; changes `StorageView.tsx`, `storageLogic.ts` and the
  PC i18n files. It does everything the plan's Task 9 says except what 9a owns, with amendment A rule 10 and rule 3
  above (tree order, opening on the 개인 메모 folder, find-or-create).

