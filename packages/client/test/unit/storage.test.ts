import { describe, expect, it, vi } from 'vitest';
import type { StorageFile, StorageFolder } from '@tarry/shared';
import { TarryError } from '../../src/errors.js';
import type { RelayClient } from '../../src/types.js';
import { createFilesApi } from '../../src/files.js';
import { STORAGE_MAX_DEPTH, createStorageApi, storageFileOf, storageFolderDepth } from '../../src/storage.js';
import { fakeSupabase, makeCtx, op, type Handler } from '../helpers/fake-supabase.js';

const T = '11111111-1111-4111-8111-111111111111';

describe('storage api (저장소)', () => {
  it('lists folders by name and files newest first', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    const api = createStorageApi(makeCtx(fake));
    await api.listFolders();
    await api.listFiles();
    expect(fake.calls.map((c) => c.name)).toEqual(['storage_folders', 'storage_files']);
    expect(op(fake.calls[0]!, 'order')).toEqual(['name', { ascending: true }]);
    expect(op(fake.calls[1]!, 'order')).toEqual(['created_at', { ascending: false }]);
  });

  it('createFolder trims, validates 1..60 and inserts for the user', async () => {
    const fake = fakeSupabase((c) => (op(c, 'insert') ? { data: op(c, 'insert')![0] } : undefined));
    const api = createStorageApi(makeCtx(fake));
    const row = await api.createFolder('  문서  ');
    expect(row).toMatchObject({ user_id: 'user-1', parent_id: null, name: '문서' });
    expect(fake.calls[0]!.name).toBe('storage_folders');
    await expect(api.createFolder('   ')).rejects.toMatchObject({ code: 'validation', message: '폴더 이름은 1~60자예요' });
    await expect(api.createFolder('x'.repeat(61))).rejects.toMatchObject({ code: 'validation' });
    await expect(api.createFolder('x'.repeat(60))).resolves.toBeDefined();
  });

  it('a duplicate folder name becomes a localized validation error (create and rename)', async () => {
    const fake = fakeSupabase(() => ({ error: { message: 'duplicate key value violates unique constraint', code: '23505' } }));
    const api = createStorageApi(makeCtx(fake));
    await expect(api.createFolder('문서')).rejects.toMatchObject({
      code: 'validation',
      message: '같은 이름의 폴더가 이미 있어요.',
    });
    await expect(api.renameFolder('f1', '문서')).rejects.toMatchObject({
      code: 'validation',
      message: '같은 이름의 폴더가 이미 있어요.',
    });
  });

  it('renameFolder / deleteFolder query shape', async () => {
    const fake = fakeSupabase(() => ({ data: { id: 'f1' } }));
    const api = createStorageApi(makeCtx(fake));
    await api.renameFolder('f1', ' 새 이름 ');
    expect(op(fake.calls[0]!, 'update')).toEqual([{ name: '새 이름' }]);
    expect(op(fake.calls[0]!, 'eq')).toEqual(['id', 'f1']);
    await api.deleteFolder('f1');
    expect(fake.calls[1]!.ops.map((o) => o.m)).toEqual(['delete', 'eq']);
    await expect(api.renameFolder('f1', '')).rejects.toMatchObject({ code: 'validation' });
  });

  it('addFile validates and inserts the metadata', async () => {
    const fake = fakeSupabase((c) => (op(c, 'insert') ? { data: op(c, 'insert')![0] } : undefined));
    const api = createStorageApi(makeCtx(fake));
    await expect(api.addFile({ transferId: 'nope', fileName: 'a', size: 1 })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.addFile({ transferId: T, fileName: '  ', size: 1 })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.addFile({ transferId: T, fileName: 'x'.repeat(256), size: 1 })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.addFile({ transferId: T, fileName: 'a', size: -1 })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.addFile({ transferId: T, fileName: 'a', size: 1.5 })).rejects.toMatchObject({ code: 'validation' });
    expect(fake.calls).toHaveLength(0);
    const row = await api.addFile({ transferId: T, fileName: ' a.pdf ', mimeType: 'application/pdf', size: 10, folderId: 'f1' });
    expect(row).toMatchObject({
      user_id: 'user-1',
      folder_id: 'f1',
      transfer_id: T,
      origin_transfer_id: T,
      file_name: 'a.pdf',
      mime_type: 'application/pdf',
      size: 10,
    });
    const top = await api.addFile({ transferId: T, fileName: 'b', size: 0 });
    expect(top).toMatchObject({ folder_id: null, mime_type: null });
  });

  it('moveFile / renameFile / deleteFile query shape', async () => {
    const fake = fakeSupabase(() => ({ data: { id: 'x' } }));
    const api = createStorageApi(makeCtx(fake));
    await api.moveFile('x', null);
    expect(fake.calls[0]!.name).toBe('storage_files');
    expect(op(fake.calls[0]!, 'update')).toEqual([{ folder_id: null }]);
    await api.moveFile('x', 'f2');
    expect(op(fake.calls[1]!, 'update')).toEqual([{ folder_id: 'f2' }]);
    await api.renameFile('x', ' n.txt ');
    expect(op(fake.calls[2]!, 'update')).toEqual([{ file_name: 'n.txt' }]);
    await expect(api.renameFile('x', ' ')).rejects.toMatchObject({ code: 'validation' });
    await api.deleteFile('x');
    expect(fake.calls.at(-1)!.ops.map((o) => o.m)).toEqual(['delete', 'eq', 'select', 'maybeSingle']);
  });

  it('completeRestore points the row at the new transfer and clears the request', async () => {
    const fake = fakeSupabase(() => ({ data: { id: 'x' } }));
    const api = createStorageApi(makeCtx(fake));
    expect(await api.completeRestore('x', T)).toEqual({ id: 'x' });
    const done = op(fake.calls[0]!, 'update')![0] as { transfer_id: string; restored_at: string; restore_requested_at: null };
    expect(done).toEqual({ transfer_id: T, restored_at: '2026-12-05T12:00:00.000Z', restore_requested_at: null });
    await expect(api.completeRestore('x', 'nope')).rejects.toMatchObject({ code: 'validation' });
  });

  it('completes only a request that is still open', async () => {
    const fake = fakeSupabase(() => ({ data: null }));
    expect(await createStorageApi(makeCtx(fake)).completeRestore('f1', T)).toBeNull();
    expect(op(fake.calls[0]!, 'not')).toEqual(['restore_requested_at', 'is', null]);
  });

  it('requestRestore marks the row with the time of the request', async () => {
    const fake = fakeSupabase(() => ({ data: { id: 'x' } }));
    await createStorageApi(makeCtx(fake)).requestRestore('x');
    expect(op(fake.calls[0]!, 'update')).toEqual([{ restore_requested_at: '2026-12-05T12:00:00.000Z' }]);
    expect(op(fake.calls[0]!, 'eq')).toEqual(['id', 'x']);
  });

  it('bulk request leaves pending ones alone and goes 100 at a time', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    await createStorageApi(makeCtx(fake)).requestRestores([...Array(150)].map((_, i) => `f${i}`));
    expect(fake.calls).toHaveLength(2);
    expect(op(fake.calls[0]!, 'is')).toEqual(['restore_requested_at', null]);
    expect((op(fake.calls[1]!, 'in') as [string, string[]])[1]).toHaveLength(50);
  });

  it('createFolder passes the parent; too-deep and duplicate errors are localized', async () => {
    const ok = fakeSupabase((c) => (op(c, 'insert') ? { data: op(c, 'insert')![0] } : undefined));
    expect(await createStorageApi(makeCtx(ok)).createFolder('하위', 'p1')).toMatchObject({ parent_id: 'p1', name: '하위' });
    const deep = fakeSupabase(() => ({ error: { message: 'storage_folder_too_deep', code: '23514' } }));
    await expect(createStorageApi(makeCtx(deep)).createFolder('넷째', 'p3')).rejects.toMatchObject({
      code: 'validation',
      message: '폴더는 3단계까지만 만들 수 있어요.',
    });
    const dup = fakeSupabase(() => ({ error: { message: 'duplicate key', code: '23505' } }));
    await expect(createStorageApi(makeCtx(dup)).createFolder('문서', 'p1')).rejects.toMatchObject({
      message: '같은 이름의 폴더가 이미 있어요.',
    });
  });

  it('storageFolderDepth counts levels from the top', () => {
    const f = (id: string, parent_id: string | null): StorageFolder => ({
      id,
      parent_id,
      user_id: 'user-1',
      name: id,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    });
    const all = [f('a', null), f('b', 'a'), f('c', 'b')];
    expect(STORAGE_MAX_DEPTH).toBe(3);
    expect(storageFolderDepth(all, null)).toBe(0);
    expect(storageFolderDepth(all, 'zzz')).toBe(0);
    expect(storageFolderDepth(all, 'a')).toBe(1);
    expect(storageFolderDepth(all, 'c')).toBe(3);
  });
});

describe('storage delete', () => {
  const relay = (remove: RelayClient['remove']): RelayClient => ({
    upload: async () => ({ id: 'x' }),
    download: async () => new Uint8Array(),
    ack: async () => undefined,
    ...(remove ? { remove } : {}),
  });
  /** `refs` = tables that still point at the transfer */
  const handler =
    (refs: string[] = []): Handler =>
    (c) => {
      if (op(c, 'delete')) return { data: { transfer_id: T } };
      return { data: refs.includes(c.name) ? [{ id: 'r' }] : [] };
    };

  it('removes the blob after the row', async () => {
    const order: string[] = [];
    const fake = fakeSupabase((c) => {
      order.push(op(c, 'delete') ? 'row' : c.name);
      return handler()(c);
    });
    const remove = vi.fn(async (id: string) => void order.push(`remove:${id}`));
    await createStorageApi(makeCtx(fake, { relay: relay(remove) })).deleteFile('f1');
    expect(order[0]).toBe('row');
    expect(order.at(-1)).toBe(`remove:${T}`);
  });

  it('keeps the blob while a message or another entry still uses it', async () => {
    for (const table of ['messages', 'storage_files']) {
      const remove = vi.fn(async () => undefined);
      const fake = fakeSupabase(handler([table]));
      await createStorageApi(makeCtx(fake, { relay: relay(remove) })).deleteFile('f1');
      expect(remove).not.toHaveBeenCalled();
    }
    const fake = fakeSupabase(handler());
    await createStorageApi(makeCtx(fake, { relay: relay(async () => undefined) })).deleteFile('f1');
    const msg = fake.calls.find((c) => c.name === 'messages')!;
    expect(op(msg, 'contains')).toEqual(['attachment_transfer_ids', [T]]);
  });

  it('keeps the blob when the reference check fails', async () => {
    const remove = vi.fn(async () => undefined);
    const fake = fakeSupabase((c) => (op(c, 'delete') ? { data: { transfer_id: T } } : { error: { message: 'offline' } }));
    await expect(createStorageApi(makeCtx(fake, { relay: relay(remove) })).deleteFile('f1')).resolves.toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it('succeeds when the relay cannot remove; does not remove when the row delete fails', async () => {
    for (const err of [{ status: 404 }, { status: 410 }, new TypeError('network')]) {
      const remove = vi.fn(async () => Promise.reject(err));
      const api = createStorageApi(makeCtx(fakeSupabase(handler()), { relay: relay(remove) }));
      await expect(api.deleteFile('f1')).resolves.toBeUndefined();
      expect(remove).toHaveBeenCalledTimes(1);
    }
    const remove = vi.fn(async () => undefined);
    const api = createStorageApi(makeCtx(fakeSupabase(() => ({ error: { message: 'nope' } })), { relay: relay(remove) }));
    await expect(api.deleteFile('f1')).rejects.toBeDefined();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('storageFileOf', () => {
  const f = (id: string, transfer_id: string, origin_transfer_id: string | null) => ({ id, transfer_id, origin_transfer_id }) as StorageFile;
  const files = [f('moved', 't2', 't1'), f('now', 't1', null), f('old', 't4', 't3')];

  it('finds a row by its current id first, then by the id it was created with', () => {
    expect(storageFileOf('t1', files)?.id).toBe('now');
    expect(storageFileOf('t2', files)?.id).toBe('moved');
    expect(storageFileOf('t3', files)?.id).toBe('old');
    expect(storageFileOf('t9', files)).toBeUndefined();
  });
});

describe('isFileStored', () => {
  /** A server that caps an unfiltered list at 1000 rows (`max_rows`) and answers a filtered question exactly. */
  const server: Handler = (c) => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ id: `f${i}`, transfer_id: i === 1200 ? T : `other-${i}` }));
    const wanted = op(c, 'eq');
    return { data: wanted ? rows.filter((r) => r.transfer_id === wanted[1]) : rows.slice(0, 1000) };
  };

  it('finds an entry that an unfiltered list would not reach', async () => {
    const fake = fakeSupabase(server);
    const api = createStorageApi(makeCtx(fake));
    await expect(api.isFileStored(T)).resolves.toBe(true);
    expect(fake.calls[0]!.name).toBe('storage_files');
    expect(op(fake.calls[0]!, 'eq')).toEqual(['transfer_id', T]);
    await expect(api.isFileStored('22222222-2222-4222-8222-222222222222')).resolves.toBe(false);
  });

  it('rejects when the server does not answer, so that no caller takes it for "not stored"', async () => {
    const api = createStorageApi(makeCtx(fakeSupabase(() => ({ error: { message: 'offline' } }))));
    await expect(api.isFileStored(T)).rejects.toBeDefined();
  });
});

describe('lists longer than one server page', () => {
  /** Serves `total` rows the way PostgREST does: at most 1000 per request, from the asked offset. */
  const paged = (total: number, failFrom = Infinity) =>
    fakeSupabase((c) => {
      const [from, to] = (op(c, 'range') as [number, number] | undefined) ?? [0, 999];
      if (from >= failFrom) return { error: { message: 'timeout' } };
      return { data: Array.from({ length: Math.max(0, Math.min(total, to + 1, from + 1000) - from) }, (_, i) => ({ id: `r${from + i}` })) };
    });

  it.each([
    ['listFiles', (f: ReturnType<typeof paged>) => createStorageApi(makeCtx(f)).listFiles()],
    ['listTransfers', (f: ReturnType<typeof paged>) => createFilesApi(makeCtx(f)).listTransfers()],
  ] as const)('%s reads every page, in one stable order', async (_name, list) => {
    const fake = paged(2500);
    const rows = await list(fake);
    expect(rows).toHaveLength(2500);
    expect(rows.at(-1)).toEqual({ id: 'r2499' });
    expect(fake.calls.map((c) => op(c, 'range'))).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    // newest first, the id deciding between rows of one moment
    for (const c of fake.calls) {
      expect(c.ops.filter((o) => o.m === 'order').map((o) => o.a)).toEqual([
        ['created_at', { ascending: false }],
        ['id'],
      ]);
    }
  });

  it.each([
    ['listFiles', (f: ReturnType<typeof paged>) => createStorageApi(makeCtx(f)).listFiles()],
    ['listTransfers', (f: ReturnType<typeof paged>) => createFilesApi(makeCtx(f)).listTransfers()],
  ] as const)('%s rejects when a later page fails, rather than hand out part of the list', async (_name, list) => {
    await expect(list(paged(2500, 1000))).rejects.toBeInstanceOf(TarryError);
  });

  it('a row that moved to the next page while reading is listed once', async () => {
    const fake = fakeSupabase((c) => {
      const from = (op(c, 'range') as [number, number])[0];
      // something newer arrived between the two requests, so the last row of page one comes again
      return { data: from === 0 ? Array.from({ length: 1000 }, (_, i) => ({ id: `r${i}` })) : [{ id: 'r999' }, { id: 'r1000' }] };
    });
    await expect(createStorageApi(makeCtx(fake)).listFiles()).resolves.toHaveLength(1001);
  });
});

