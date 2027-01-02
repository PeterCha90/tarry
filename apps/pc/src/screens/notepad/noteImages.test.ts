import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../../data/mock/client';
import { solidPng } from '../../data/mock/png';
import { createNoteImages, NOTE_IMAGE_ARRIVE_MS } from './noteImages';

const mk = () => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', demo: false });
const images = (c: ReturnType<typeof mk>, maxBytes = 1_000_000) =>
  createNoteImages(c, { folderName: () => '메모장 사진', oldFolderNames: ['기록 사진'], tooLarge: (name) => `${name} 너무 큼`, maxBytes });
const png = (name = 'cat.png') => new File([solidPng(4, 3, [200, 120, 40]) as BlobPart], name, { type: 'image/png' });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('note pictures on the PC', () => {
  it('stores a dropped picture as a 저장소 file in one top-level folder and answers with its reference', async () => {
    const c = mk();
    const im = images(c);
    const a = await im.upload(png('cat.png'));
    const b = await im.upload(png('dog.png'));
    const { folders, files } = c.storage.getSnapshot();
    expect(folders.filter((f) => f.name === '메모장 사진' && f.parent_id === null)).toHaveLength(1);
    expect(files.map((f) => f.folder_id)).toEqual([folders[0]!.id, folders[0]!.id]);
    const cat = files.find((f) => f.file_name === 'cat.png')!;
    expect(a).toEqual({ src: `tarry-file:${cat.id}`, alt: 'cat.png' });
    expect(b.src).not.toBe(a.src);
  });

  it('renames a folder left from the old name instead of making a second one', async () => {
    const c = mk();
    const old = await c.storage.createFolder('기록 사진', null);
    const im = images(c);
    await im.renameOldFolder();
    expect(c.storage.getSnapshot().folders.map((f) => [f.id, f.name])).toEqual([[old.id, '메모장 사진']]);
    await im.upload(png('cat.png'));
    expect(c.storage.getSnapshot().folders).toHaveLength(1);
    expect(c.storage.getSnapshot().files[0]!.folder_id).toBe(old.id);
  });

  it('uploads into the old folder, renamed, when it is the only one', async () => {
    const c = mk();
    const old = await c.storage.createFolder('기록 사진', null);
    await images(c).upload(png('cat.png'));
    expect(c.storage.getSnapshot().folders.map((f) => [f.id, f.name])).toEqual([[old.id, '메모장 사진']]);
  });

  it('leaves the old folder alone when one with the new name is already there', async () => {
    const c = mk();
    await c.storage.createFolder('기록 사진', null);
    await c.storage.createFolder('메모장 사진', null);
    await images(c).renameOldFolder();
    expect(c.storage.getSnapshot().folders.map((f) => f.name).sort()).toEqual(['기록 사진', '메모장 사진']);
  });

  it('refuses a picture over the upload limit and stores nothing', async () => {
    const c = mk();
    await expect(images(c, 10).upload(png('big.png'))).rejects.toThrow('big.png 너무 큼');
    expect(c.storage.getSnapshot().files).toHaveLength(0);
  });

  it('gives the editor a local address for a stored picture and nothing for anything else', async () => {
    const made = vi.fn(() => 'blob:tarry/1');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made }));
    const c = mk();
    const { src } = await images(c).upload(png());
    // a second instance has nothing in hand: it reads the file back
    const other = images(c);
    expect(await other.resolve(src)).toBe('blob:tarry/1');
    expect(await other.resolve(src)).toBe('blob:tarry/1');
    expect(await other.resolve('https://example.com/a.png')).toBeNull();
    // a row that never arrives is given up on after the arrival wait
    vi.useFakeTimers();
    const unknown = other.resolve('tarry-file:00000000-0000-4000-8000-000000000000');
    await vi.advanceTimersByTimeAsync(NOTE_IMAGE_ARRIVE_MS);
    expect(await unknown).toBeNull();
  });

  it('asks the server once for a picture this PC has no copy of, and gives up at once when it is not there', async () => {
    const c = mk();
    const { src } = await images(c).upload(png());
    const fetchAttachment = vi.spyOn(c.chat, 'fetchAttachment').mockRejectedValue(new Error('not found'));
    // no timer is advanced: a wait for anything would leave this pending
    vi.useFakeTimers();
    await expect(images(c).resolve(src)).resolves.toBeNull();
    expect(fetchAttachment).toHaveBeenCalledTimes(1);
  });

  it('asks other devices for a missing picture only when it is shown, never for an export', async () => {
    const c = mk();
    const { src } = await images(c).upload(png());
    const fetchAttachment = vi.spyOn(c.chat, 'fetchAttachment').mockRejectedValue(new Error('not found'));
    await images(c).exportFile(`![cat](${src})`, '기록');
    await images(c).embed(`![cat](${src})`);
    expect(fetchAttachment).toHaveBeenCalledTimes(2);
    for (const call of fetchAttachment.mock.calls) expect(call[1]?.restore).toBeFalsy();
    await images(c).resolve(src);
    expect(fetchAttachment.mock.calls[2]![1]).toEqual({ restore: true });
  });

  it('waits for a picture that arrives after the note that shows it', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:tarry/late' }));
    const c = mk();
    const { src } = await images(c).upload(png());
    const real = c.storage.getSnapshot;
    let here = false;
    const listeners = new Set<() => void>();
    vi.spyOn(c.storage, 'getSnapshot').mockImplementation(() => (here ? real() : { ...real(), files: [] }));
    vi.spyOn(c.storage, 'subscribe').mockImplementation((l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    });
    const shown = images(c).resolve(src);
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    here = true;
    for (const l of [...listeners]) l();
    expect(await shown).toBe('blob:tarry/late');
    expect(listeners.size).toBe(0);
  });

  it('exports a note that stands on its own: pictures written in, missing ones counted, named after the first line', async () => {
    const c = mk();
    const im = images(c);
    const { src } = await im.upload(png());
    const gone = 'tarry-file:00000000-0000-4000-8000-000000000000';
    const out = await im.exportFile(`# 여행: 계획/초안\n\n![cat](${src})\n\n![x](${gone})`, '기록');
    const text = new TextDecoder().decode(out.bytes);
    expect(out.name).toBe('여행 계획 초안.md');
    expect(out.missing).toBe(1);
    expect(text).toMatch(/!\[cat\]\(data:image\/png;base64,[A-Za-z0-9+/=]+\)/);
    expect(text).toContain(`![x](${gone})`);
    expect(text.endsWith('\n')).toBe(true);
    expect((await im.exportFile('', '기록')).name).toBe('기록.md');
  });
});
