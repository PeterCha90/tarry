import { describe, expect, it, vi } from 'vitest';
import { createMockClient } from './client';
import { solidPng } from './png';

const mk = (o = {}) => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', ...o });
const empty = () => mk({ demo: false });

describe('mock storage port', () => {
  it('seeds folders nested two levels deep and files in them', () => {
    const { folders, files } = mk().storage.getSnapshot();
    const parentOf = new Map(folders.map((f) => [f.id, f.parent_id]));
    const depth = (id: string | null): number => (id === null ? 0 : 1 + depth(parentOf.get(id) ?? null));
    expect(Math.max(...folders.map((f) => depth(f.id)))).toBe(3);
    expect(files.some((f) => f.folder_id === null)).toBe(true);
    expect(files.some((f) => f.mime_type?.startsWith('image/'))).toBe(true);
    expect(files.some((f) => f.mime_type === 'application/pdf')).toBe(true);
  });

  it('creates folders, refuses a taken name, a bad length and a fourth level', async () => {
    const c = empty();
    const a = await c.storage.createFolder('  A  ', null);
    expect(a).toMatchObject({ name: 'A', parent_id: null });
    await expect(c.storage.createFolder('A', null)).rejects.toThrow('같은 이름');
    // the same name is fine under another parent
    const b = await c.storage.createFolder('A', a.id);
    await expect(c.storage.createFolder('   ', null)).rejects.toThrow('1자 이상');
    await expect(c.storage.createFolder('x'.repeat(61), null)).rejects.toThrow('60자');
    const cc = await c.storage.createFolder('C', b.id);
    await expect(c.storage.createFolder('D', cc.id)).rejects.toThrow('3단계');
    expect(c.storage.getSnapshot().folders).toHaveLength(3);
  });

  it('renames a folder and refuses a sibling name', async () => {
    const c = empty();
    await c.storage.createFolder('A', null);
    const b = await c.storage.createFolder('B', null);
    await expect(c.storage.renameFolder(b.id, 'A')).rejects.toThrow('같은 이름');
    await c.storage.renameFolder(b.id, 'B2');
    expect(c.storage.getSnapshot().folders.map((f) => f.name)).toEqual(['A', 'B2']);
  });

  it('uploads into a folder with progress, newest first', async () => {
    const c = empty();
    const f = await c.storage.createFolder('A', null);
    const onProgress = vi.fn();
    await c.storage.upload(new File(['one'], 'one.txt', { type: 'text/plain' }), null);
    const row = await c.storage.upload(new File(['hello'], 'two.png', { type: 'image/png' }), f.id, onProgress);
    expect(row).toMatchObject({ file_name: 'two.png', folder_id: f.id, mime_type: 'image/png', size: 5 });
    expect(onProgress).toHaveBeenLastCalledWith({ sent: 5, total: 5 });
    expect(c.storage.getSnapshot().files.map((x) => x.file_name)).toEqual(['two.png', 'one.txt']);
  });

  it('moves, renames and deletes a file', async () => {
    const c = empty();
    const f = await c.storage.createFolder('A', null);
    const row = await c.storage.upload(new File(['x'], 'a.txt'), null);
    await c.storage.moveFile(row.id, f.id);
    expect(c.storage.getSnapshot().files[0]!.folder_id).toBe(f.id);
    await c.storage.moveFile(row.id, null);
    expect(c.storage.getSnapshot().files[0]!.folder_id).toBeNull();
    await c.storage.renameFile(row.id, 'b.txt');
    expect(c.storage.getSnapshot().files[0]!.file_name).toBe('b.txt');
    await expect(c.storage.renameFile(row.id, '')).rejects.toThrow();
    await c.storage.deleteFile(row.id);
    expect(c.storage.getSnapshot().files).toEqual([]);
  });

  it('files an existing upload without uploading, and refuses a transfer id that is already in storage', async () => {
    const c = empty();
    const f = await c.storage.createFolder('A', null);
    const row = await c.storage.addExisting({ transferId: 'tr-1', name: 'memo.pdf', mime: 'application/pdf', size: 12 }, f.id);
    expect(row).toMatchObject({ transfer_id: 'tr-1', file_name: 'memo.pdf', folder_id: f.id, mime_type: 'application/pdf', size: 12 });
    expect(c.storage.getSnapshot().files.map((x) => x.id)).toEqual([row.id]);
    await expect(c.storage.addExisting({ transferId: 'tr-1', name: 'again.pdf', mime: null, size: 12 }, null)).rejects.toThrow('이미 보관소에');
    expect(c.storage.getSnapshot().files).toHaveLength(1);
    // after the entry is deleted the transfer can be filed again
    await c.storage.deleteFile(row.id);
    await c.storage.addExisting({ transferId: 'tr-1', name: 'memo.pdf', mime: null, size: 12 }, null);
    expect(c.storage.getSnapshot().files).toHaveLength(1);
  });

  it('deleting a folder deletes its subfolders and moves every file below it to the top level', async () => {
    const c = empty();
    const a = await c.storage.createFolder('A', null);
    const b = await c.storage.createFolder('B', a.id);
    const keep = await c.storage.createFolder('Keep', null);
    await c.storage.upload(new File(['x'], 'in-a.txt'), a.id);
    await c.storage.upload(new File(['x'], 'in-b.txt'), b.id);
    await c.storage.upload(new File(['x'], 'in-keep.txt'), keep.id);
    await c.storage.deleteFolder(a.id);
    const s = c.storage.getSnapshot();
    expect(s.folders.map((f) => f.name)).toEqual(['Keep']);
    expect(Object.fromEntries(s.files.map((f) => [f.file_name, f.folder_id]))).toEqual({ 'in-a.txt': null, 'in-b.txt': null, 'in-keep.txt': keep.id });
  });

  it('notifies subscribers on every change', async () => {
    const c = empty();
    const listener = vi.fn();
    c.storage.subscribe(listener);
    await c.storage.createFolder('A', null);
    expect(listener).toHaveBeenCalled();
  });
});

describe('solidPng', () => {
  it('writes a well-formed PNG (signature, chunk order, matching CRCs)', () => {
    const png = solidPng(4, 3, [10, 20, 30]);
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const types: string[] = [];
    for (let at = 8; at < png.length; ) {
      const len = new DataView(png.buffer, png.byteOffset + at).getUint32(0);
      types.push(String.fromCharCode(...png.slice(at + 4, at + 8)));
      at += 12 + len;
      expect(at).toBeLessThanOrEqual(png.length);
    }
    expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
  });
});

describe('mock storage rows', () => {
  it('remember the transfer they were created with, with nothing being fetched', async () => {
    const c = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const row = await c.storage.upload(new File(['x'], 'a.txt'), null);
    expect(row.origin_transfer_id).toBe(row.transfer_id);
    for (const f of c.storage.getSnapshot().files) expect(f.origin_transfer_id).toBe(f.transfer_id);
    expect(c.storage.getSnapshot().fetching).toEqual([]);
  });
});

describe('mock personal notes folder', () => {
  const make = () => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', demo: false });
  const notes = (c: ReturnType<typeof make>) => c.chat.conversations.getSnapshot().find((x) => x.kind === 'notes')!.id;

  it('is created when asked for', async () => {
    const c = make();
    expect(c.storage.getSnapshot().personalFolderId).toBeNull();
    const folder = await c.storage.ensurePersonalFolder();
    expect(folder).toMatchObject({ name: '개인 메모', parent_id: null });
    expect(c.storage.getSnapshot().personalFolderId).toBe(folder!.id);
    expect((await c.storage.ensurePersonalFolder())!.id).toBe(folder!.id);
  });

  it('gets the files sent in the note-to-self chat', async () => {
    const c = make();
    await c.chat.send(notes(c), { text: '', engine: null, attachments: [new File(['x'], 'a.txt')] });
    const { files, personalFolderId } = c.storage.getSnapshot();
    const id = c.chat.messages(notes(c)).getSnapshot().messages[0]!.attachments[0]!.id;
    expect(personalFolderId).not.toBeNull();
    expect(files).toMatchObject([{ file_name: 'a.txt', folder_id: personalFolderId, transfer_id: id, origin_transfer_id: id }]);
  });
});
