import { describe, expect, it, vi } from 'vitest';
import type { StorageFile, StorageFolder } from '@tarry/shared';
import type { AttachmentRef, ChatMessage } from '../ports';
import { createPersonalNotes, personalFolderOf } from './personalNotes';

const NAMES = ['Personal notes', '개인 메모'];

const folderRow = (id: string, name: string, parent_id: string | null = null, created_at = '2026-01-01T00:00:00Z') =>
  ({ id, name, parent_id, created_at }) as StorageFolder;
const fileRow = (id: string, transfer_id: string, folder_id: string | null = null, origin_transfer_id: string | null = null) =>
  ({ id, transfer_id, origin_transfer_id, folder_id }) as StorageFile;
const att = (id: string): AttachmentRef => ({ id, name: `${id}.pdf`, size: 7, mime: 'application/pdf' });
const msg = (id: string, ...ids: string[]) => ({ id, attachments: ids.map(att) }) as ChatMessage;

/** What @tarry/client throws for a Postgres unique violation. */
const uniqueViolation = () => Object.assign(new Error('duplicate key'), { cause: { code: '23505' } });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function setup(init: { folders?: StorageFolder[]; files?: StorageFile[]; savedId?: string | null; copies?: string[] } = {}) {
  const state = { folders: init.folders ?? [], files: init.files ?? [], savedId: init.savedId ?? null };
  const deps = {
    names: { current: '개인 메모', all: NAMES },
    saved: {
      get: () => state.savedId,
      set: vi.fn((id: string) => {
        state.savedId = id;
      }),
    },
    listFolders: vi.fn(async () => [...state.folders]),
    createFolder: vi.fn(async (name: string) => {
      const f = folderRow(`new-${state.folders.length}`, name);
      state.folders.push(f);
      return f;
    }),
    listFiles: vi.fn(async () => [...state.files]),
    addFile: vi.fn(async (input: { transferId: string; fileName: string; mimeType: string | null; size: number; folderId: string }) => {
      const row = fileRow(`row-${input.transferId}`, input.transferId, input.folderId, input.transferId);
      state.files.push(row);
      return row;
    }),
    deleteFile: vi.fn(async (_id: string) => {}),
    hasCopy: vi.fn(async (id: string) => (init.copies ?? []).includes(id)),
    removeAttachment: vi.fn(async (_messageId: string, _transferId: string) => {}),
  };
  return { notes: createPersonalNotes(deps), deps, state };
}

const filedIds = (s: ReturnType<typeof setup>) => s.deps.addFile.mock.calls.map(([i]) => i.transferId);

describe('personalFolderOf', () => {
  it('prefers the saved folder, whatever its name', () => {
    const folders = [folderRow('a', '개인 메모'), folderRow('b', 'renamed')];
    expect(personalFolderOf(folders, NAMES, 'b')?.id).toBe('b');
  });

  it('else takes the oldest top-level folder with one of the names', () => {
    const folders = [
      folderRow('new', '개인 메모', null, '2026-03-01T00:00:00Z'),
      folderRow('nested', 'Personal notes', 'new', '2026-01-01T00:00:00Z'),
      folderRow('old', 'Personal notes', null, '2026-02-01T00:00:00Z'),
    ];
    expect(personalFolderOf(folders, NAMES, 'gone')?.id).toBe('old');
  });

  it('ignores a saved folder that is no longer top level', () => {
    expect(personalFolderOf([folderRow('x', 'x'), folderRow('n', '개인 메모', 'x')], NAMES, 'n')).toBeUndefined();
  });
});

describe('folder()', () => {
  it('returns the saved folder without creating', async () => {
    const s = setup({ folders: [folderRow('b', 'renamed')], savedId: 'b' });
    expect((await s.notes.folder()).id).toBe('b');
    expect(s.deps.createFolder).not.toHaveBeenCalled();
  });

  it('finds by name and saves the id', async () => {
    const s = setup({ folders: [folderRow('a', 'Personal notes')], savedId: 'gone' });
    expect((await s.notes.folder()).id).toBe('a');
    expect(s.state.savedId).toBe('a');
  });

  it('creates with the current name when only a nested folder matches', async () => {
    const s = setup({ folders: [folderRow('x', 'x'), folderRow('n', '개인 메모', 'x')] });
    const f = await s.notes.folder();
    expect(s.deps.createFolder).toHaveBeenCalledWith('개인 메모');
    expect(s.state.savedId).toBe(f.id);
  });

  it('creates one folder for two calls at the same time', async () => {
    const s = setup();
    const [a, b] = await Promise.all([s.notes.folder(), s.notes.folder()]);
    expect(a.id).toBe(b.id);
    expect(s.deps.createFolder).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failure', async () => {
    const s = setup();
    s.deps.createFolder.mockRejectedValueOnce(new Error('offline'));
    await expect(s.notes.folder()).rejects.toThrow('offline');
    await expect(s.notes.folder()).resolves.toMatchObject({ name: '개인 메모' });
  });

  it('uses the folder another PC created at the same moment', async () => {
    const s = setup();
    s.deps.createFolder.mockImplementationOnce(async () => {
      s.state.folders.push(folderRow('theirs', '개인 메모'));
      throw new Error('name taken');
    });
    expect((await s.notes.folder()).id).toBe('theirs');
    expect(s.state.savedId).toBe('theirs');
  });

  it('after reset, neither shares nor saves the previous account’s lookup', async () => {
    const s = setup();
    const slow = deferred<StorageFolder[]>();
    s.deps.listFolders.mockImplementationOnce(() => slow.promise);
    const old = s.notes.folder();
    old.catch(() => undefined);
    s.notes.reset();
    const fresh = await s.notes.folder();
    slow.resolve([folderRow('first-account', '개인 메모')]);
    await expect(old).rejects.toThrow();
    expect(s.state.savedId).toBe(fresh.id);
  });
});

describe('folder names differing in case', () => {
  it('uses an existing top-level folder and creates nothing', async () => {
    const s = setup({ folders: [folderRow('a', 'Personal Notes')] });
    expect((await s.notes.folder()).id).toBe('a');
    expect(s.deps.createFolder).not.toHaveBeenCalled();
  });

  it('finds it on the lookup after a failed create', async () => {
    const s = setup();
    s.deps.createFolder.mockImplementationOnce(async () => {
      s.state.folders.push(folderRow('theirs', 'PERSONAL NOTES'));
      throw new Error('name taken');
    });
    expect((await s.notes.folder()).id).toBe('theirs');
  });
});

describe('fileAttachments()', () => {
  it('files each attachment without a row in the personal folder', async () => {
    const s = setup({ folders: [folderRow('p', '개인 메모')] });
    await s.notes.fileAttachments([att('t1')]);
    expect(s.deps.addFile).toHaveBeenCalledWith({ transferId: 't1', fileName: 't1.pdf', mimeType: 'application/pdf', size: 7, folderId: 'p' });
  });

  it('skips those with a row, also by origin id, and then creates nothing', async () => {
    const s = setup({ files: [fileRow('r1', 't1'), fileRow('r2', 'moved', null, 't2')] });
    await s.notes.fileAttachments([att('t1'), att('t2')]);
    expect(s.deps.addFile).not.toHaveBeenCalled();
    expect(s.deps.createFolder).not.toHaveBeenCalled();
  });

  it('goes on after a failed or already filed one and never throws', async () => {
    const s = setup();
    s.deps.addFile.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(uniqueViolation());
    await expect(s.notes.fileAttachments([att('t1'), att('t2'), att('t3')])).resolves.toBeUndefined();
    expect(filedIds(s)).toEqual(['t1', 't2', 't3']);
  });

  it('never throws when the folder or the list fails', async () => {
    const s = setup();
    s.deps.createFolder.mockRejectedValueOnce(new Error('offline'));
    await expect(s.notes.fileAttachments([att('t1')])).resolves.toBeUndefined();
    s.deps.listFiles.mockRejectedValueOnce(new Error('offline'));
    await expect(s.notes.fileAttachments([att('t1')])).resolves.toBeUndefined();
    expect(s.deps.addFile).not.toHaveBeenCalled();
  });

  it('stops filing when the account changes midway', async () => {
    const s = setup();
    s.deps.addFile.mockImplementationOnce(async (i) => {
      s.notes.reset();
      return fileRow('r', i.transferId);
    });
    await s.notes.fileAttachments([att('t1'), att('t2')]);
    expect(filedIds(s)).toEqual(['t1']);
  });
});

describe('account change during the copy check', () => {
  it('creates and saves no folder for the new account', async () => {
    const s = setup();
    s.deps.hasCopy.mockImplementationOnce(async () => {
      s.notes.reset();
      return true;
    });
    expect(await s.notes.catchUp([msg('m1', 't1')])).toBe(0);
    expect(s.deps.createFolder).not.toHaveBeenCalled();
    expect(s.deps.saved.set).not.toHaveBeenCalled();
    expect(s.deps.addFile).not.toHaveBeenCalled();
  });
});

describe('catchUp()', () => {
  it('is not used up by a call with no attachments', async () => {
    const s = setup({ copies: ['t1'] });
    expect(await s.notes.catchUp([])).toBe(0);
    expect(await s.notes.catchUp([msg('m0')])).toBe(0);
    expect(await s.notes.catchUp([msg('m1', 't1')])).toBe(1);
  });

  it('files only what this PC holds and has no row, and counts it', async () => {
    const s = setup({ files: [fileRow('r1', 't1')], copies: ['t1', 't2'] });
    expect(await s.notes.catchUp([msg('m1', 't1', 't2'), msg('m2', 't3', 't2')])).toBe(1);
    expect(filedIds(s)).toEqual(['t2']);
  });

  it('says whether it still has to run', async () => {
    const s = setup({ copies: ['t1'] });
    expect(s.notes.due()).toBe(true);
    s.deps.addFile.mockRejectedValueOnce(new Error('offline'));
    await s.notes.catchUp([msg('m1', 't1')]);
    expect(s.notes.due()).toBe(true);
    await s.notes.catchUp([msg('m1', 't1')]);
    expect(s.notes.due()).toBe(false);
    s.notes.reset();
    expect(s.notes.due()).toBe(true);
  });

  it('runs once until reset', async () => {
    const s = setup({ copies: ['t1', 't2'] });
    await s.notes.catchUp([msg('m1', 't1')]);
    vi.clearAllMocks();
    expect(await s.notes.catchUp([msg('m2', 't2')])).toBe(0);
    expect(s.deps.listFiles).not.toHaveBeenCalled();
    expect(s.deps.hasCopy).not.toHaveBeenCalled();
    s.notes.reset();
    expect(await s.notes.catchUp([msg('m2', 't2')])).toBe(1);
  });

  it('runs once for two calls at the same time', async () => {
    const s = setup({ copies: ['t1'] });
    const counts = await Promise.all([s.notes.catchUp([msg('m1', 't1')]), s.notes.catchUp([msg('m1', 't1')])]);
    expect(counts).toEqual([1, 0]);
  });

  it('may be retried after the list failed', async () => {
    const s = setup({ copies: ['t1'] });
    s.deps.listFiles.mockRejectedValueOnce(new Error('offline'));
    expect(await s.notes.catchUp([msg('m1', 't1')])).toBe(0);
    expect(await s.notes.catchUp([msg('m1', 't1')])).toBe(1);
  });

  it('may be retried after one attachment failed, having filed the others', async () => {
    const s = setup({ copies: ['t1', 't2'] });
    s.deps.addFile.mockRejectedValueOnce(new Error('offline'));
    expect(await s.notes.catchUp([msg('m1', 't1', 't2')])).toBe(1);
    expect(await s.notes.catchUp([msg('m1', 't1', 't2')])).toBe(1);
  });

  it('treats a unique violation as done', async () => {
    const s = setup({ copies: ['t1'] });
    s.deps.addFile.mockRejectedValueOnce(uniqueViolation());
    expect(await s.notes.catchUp([msg('m1', 't1')])).toBe(0);
    await s.notes.catchUp([msg('m1', 't1')]);
    expect(s.deps.addFile).toHaveBeenCalledTimes(1);
  });
});

describe('chatDeleted()', () => {
  const folders = [folderRow('p', '개인 메모'), folderRow('other', 'Work')];

  it('deletes only rows still in the personal folder', async () => {
    const s = setup({
      folders,
      files: [fileRow('in', 'moved', 'p', 't1'), fileRow('out', 't2', 'other'), fileRow('top', 't3')],
    });
    await s.notes.chatDeleted([att('t1'), att('t2'), att('t3'), att('t4')]);
    expect(s.deps.deleteFile.mock.calls).toEqual([['in']]);
  });

  it('creates and deletes nothing when there is no personal folder', async () => {
    const s = setup({ files: [fileRow('top', 't1')] });
    await s.notes.chatDeleted([att('t1')]);
    expect(s.deps.createFolder).not.toHaveBeenCalled();
    expect(s.deps.deleteFile).not.toHaveBeenCalled();
  });

  it('goes on after a failure and never throws', async () => {
    const s = setup({ folders, files: [fileRow('a', 't1', 'p'), fileRow('b', 't2', 'p')] });
    s.deps.deleteFile.mockRejectedValueOnce(new Error('offline'));
    await expect(s.notes.chatDeleted([att('t1'), att('t2')])).resolves.toBeUndefined();
    expect(s.deps.deleteFile.mock.calls).toEqual([['a'], ['b']]);
    s.deps.listFolders.mockRejectedValueOnce(new Error('offline'));
    await expect(s.notes.chatDeleted([att('t1')])).resolves.toBeUndefined();
  });
});

describe('storageDeleted()', () => {
  it('removes every attachment of the current or the first transfer id', async () => {
    const s = setup();
    await s.notes.storageDeleted(fileRow('r', 'now', null, 'first'), [msg('m1', 'first', 'x'), msg('m2', 'now')]);
    expect(s.deps.removeAttachment.mock.calls).toEqual([
      ['m1', 'first'],
      ['m2', 'now'],
    ]);
  });

  it('matches a row without an origin by transfer id only', async () => {
    const s = setup();
    await s.notes.storageDeleted(fileRow('r', 'now'), [msg('m1', 'first', 'now')]);
    expect(s.deps.removeAttachment.mock.calls).toEqual([['m1', 'now']]);
  });

  it('goes on after a failure, never throws, and says that one was left', async () => {
    const s = setup();
    s.deps.removeAttachment.mockRejectedValueOnce(new Error('offline'));
    await expect(s.notes.storageDeleted(fileRow('r', 't1'), [msg('m1', 't1'), msg('m2', 't1')])).resolves.toBe(false);
    expect(s.deps.removeAttachment).toHaveBeenCalledTimes(2);
  });

  it('says true when all are off their notes, or none was on one', async () => {
    const s = setup();
    await expect(s.notes.storageDeleted(fileRow('r', 't1'), [msg('m1', 't1')])).resolves.toBe(true);
    await expect(s.notes.storageDeleted(fileRow('r', 't1'), [msg('m1', 'x')])).resolves.toBe(true);
  });

  it('says false when the account changed before it finished', async () => {
    const s = setup();
    const done = s.notes.storageDeleted(fileRow('r', 't1'), [msg('m1', 't1'), msg('m2', 't1')]);
    s.notes.reset();
    await expect(done).resolves.toBe(false);
  });
});
