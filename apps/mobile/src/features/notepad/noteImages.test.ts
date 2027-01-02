import type { StorageFile } from '@tarry/shared';
import type { ChatAttachment } from '@/data/ports';
import { buildNoteExport, createNoteImageResolver, imageMime, type NoteImageDeps } from './noteImages';

const ID = '11111111-1111-4111-8111-111111111111';
const ref = `tarry-file:${ID}`;

const noCut = async () => null;

const row = (over: Partial<StorageFile> = {}): StorageFile => ({
  id: ID,
  user_id: 'u',
  folder_id: null,
  transfer_id: 'old-transfer',
  file_name: 'cat.jpg',
  mime_type: null,
  size: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...over,
} as StorageFile);

function fakeStore(initial: { files: StorageFile[]; loading?: boolean }) {
  let state = { files: initial.files, loading: initial.loading ?? false };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    set(next: Partial<typeof state>) {
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    },
  };
}

function setup(over: Partial<NoteImageDeps> = {}, files: StorageFile[] = [row()]) {
  const store = fakeStore({ files });
  const locate = jest.fn(async (_a: ChatAttachment) => 'file:///local/cat.jpg' as string | null);
  const toDataUrl = jest.fn(async (uri: string, mime: string) => `data:${mime};uri=${uri}`);
  const requestRestore = jest.fn(async (_id: string) => ({ ok: true }));
  const deps: NoteImageDeps = { store, locate, toDataUrl, requestRestore, held: async () => null, ...over };
  return { store, locate, toDataUrl, requestRestore, resolver: createNoteImageResolver(deps) };
}

describe('imageMime', () => {
  it('prefers the row, then the extension, then png', () => {
    expect(imageMime({ mime_type: 'image/heic', file_name: 'a.png' })).toBe('image/heic');
    expect(imageMime({ mime_type: null, file_name: 'A.JPG' })).toBe('image/jpeg');
    expect(imageMime({ mime_type: null, file_name: 'a.webp' })).toBe('image/webp');
    expect(imageMime({ mime_type: null, file_name: 'a.gif' })).toBe('image/gif');
    expect(imageMime({ mime_type: null, file_name: 'a.bin' })).toBe('image/png');
  });
});

describe('resolving a picture reference', () => {
  it('is null when it is not a picture reference', async () => {
    const { resolver, locate } = setup();
    expect(await resolver.resolve('https://x/y.png')).toBeNull();
    expect(locate).not.toHaveBeenCalled();
  });

  it('is null for a row that does not exist', async () => {
    const { resolver } = setup({}, []);
    expect(await resolver.resolve(ref)).toBeNull();
  });

  it('waits for a picture that arrives after the note that shows it, but only when asked to', async () => {
    const { resolver, store } = setup({}, []);
    const shown = resolver.resolve(ref, 5_000);
    expect(await resolver.resolve(ref)).toBeNull();
    store.set({ files: [row()] });
    expect(await shown).toBe('data:image/jpeg;uri=file:///local/cat.jpg');
  });

  it('is the data URL of the local copy', async () => {
    const { resolver, locate } = setup();
    expect(await resolver.resolve(ref)).toBe('data:image/jpeg;uri=file:///local/cat.jpg');
    expect(locate.mock.calls[0]![0].id).toBe('old-transfer');
  });

  it('waits for the storage list to load before it calls the row missing', async () => {
    const { resolver, store } = setup();
    store.set({ loading: true });
    const p = resolver.resolve(ref);
    await Promise.resolve();
    store.set({ loading: false });
    expect(await p).toContain('data:image/jpeg');
  });

  it('gives up waiting for a list that never loads', async () => {
    jest.useFakeTimers();
    try {
      const { resolver, store } = setup();
      store.set({ loading: true, files: [] });
      const p = resolver.resolve(ref);
      await jest.advanceTimersByTimeAsync(10_001);
      expect(await p).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('tries once for a file the server no longer has and is then missing, with no waiting', async () => {
    const { resolver, locate } = setup();
    locate.mockImplementation(async (_a: ChatAttachment, opts?: unknown) => {
      (opts as { onExpired: () => void }).onExpired();
      return null;
    });
    // fake timers are off: a wait would time the test out
    expect(await resolver.resolve(ref)).toBeNull();
    expect(locate).toHaveBeenCalledTimes(1);
  });

  it('is null without a way to locate files, and when anything throws', async () => {
    expect(await setup({ locate: null }).resolver.resolve(ref)).toBeNull();
    const { resolver, toDataUrl } = setup();
    toDataUrl.mockRejectedValueOnce(new Error('disk'));
    expect(await resolver.resolve(ref)).toBeNull();
  });

  it('shares one lookup between calls for the same reference in flight', async () => {
    const { resolver, locate } = setup();
    const [a, b] = await Promise.all([resolver.resolve(ref), resolver.resolve(ref)]);
    expect(a).toBe(b);
    expect(locate).toHaveBeenCalledTimes(1);
  });

  it('stops pending waits on dispose', async () => {
    const { resolver, store } = setup();
    store.set({ loading: true, files: [] });
    const p = resolver.resolve(ref);
    resolver.dispose();
    expect(await p).toBeNull();
  });
});

/** The relay no longer has the transfer: `locate` says so and finds nothing. */
const gone = async (_a: ChatAttachment, opts?: unknown) => {
  (opts as { onExpired: () => void }).onExpired();
  return null;
};
const settled = () => new Promise((r) => setTimeout(r, 0));

describe('a picture that is not on this phone', () => {
  it('held copy is used without asking', async () => {
    const { resolver, locate, requestRestore } = setup({ held: async () => 'file:///old.jpg' });
    expect(await resolver.resolve(ref, 20_000)).toBe('data:image/jpeg;uri=file:///old.jpg');
    expect(locate).not.toHaveBeenCalled();
    expect(requestRestore).not.toHaveBeenCalled();
  });

  it('asks when the server no longer has it and waits for the new upload', async () => {
    const { resolver, store, locate, requestRestore } = setup();
    locate.mockImplementationOnce(gone);
    const shown = resolver.resolve(ref, 20_000);
    await settled();
    store.set({ files: [row({ transfer_id: 'new-transfer' })] });
    expect(await shown).toBe('data:image/jpeg;uri=file:///local/cat.jpg');
    expect(requestRestore).toHaveBeenCalledTimes(1);
    expect(requestRestore).toHaveBeenCalledWith(ID);
    expect(locate.mock.calls[1]![0].id).toBe('new-transfer');
  });

  it('does not ask again while a request is open, and still takes the new upload', async () => {
    const { resolver, store, locate, requestRestore } = setup({}, [row({ restore_requested_at: '2026-01-02T00:00:00Z' })]);
    locate.mockImplementationOnce(gone);
    const shown = resolver.resolve(ref, 20_000);
    await settled();
    store.set({ files: [row({ transfer_id: 'new-transfer' })] });
    expect(await shown).toBe('data:image/jpeg;uri=file:///local/cat.jpg');
    expect(requestRestore).not.toHaveBeenCalled();
  });

  it('does not ask when the file was uploaded again while it was looked for', async () => {
    const { resolver, store, locate, requestRestore } = setup();
    locate.mockImplementationOnce(async (a: ChatAttachment, opts?: unknown) => {
      store.set({ files: [row({ transfer_id: 'new-transfer' })] });
      return gone(a, opts);
    });
    expect(await resolver.resolve(ref, 20_000)).toBe('data:image/jpeg;uri=file:///local/cat.jpg');
    expect(requestRestore).not.toHaveBeenCalled();
  });

  it('says nothing about other devices for a picture that is here or failed for another reason', async () => {
    const report = jest.fn();
    await setup({ held: async () => 'file:///old.jpg' }).resolver.resolve(ref, 20_000, report);
    await setup().resolver.resolve(ref, 20_000, report);
    await setup({ locate: async () => null }).resolver.resolve(ref, 20_000, report);
    await setup({ locate: null }).resolver.resolve(ref, 20_000, report);
    expect(report).not.toHaveBeenCalled();
  });

  it('reports the wait only once it has asked, and no miss when the picture comes', async () => {
    let asked!: (r: { ok: boolean }) => void;
    const { resolver, store, locate } = setup({ requestRestore: () => new Promise((r) => (asked = r)) });
    locate.mockImplementationOnce(gone);
    const report = jest.fn();
    const shown = resolver.resolve(ref, 20_000, report);
    await settled();
    expect(report).not.toHaveBeenCalled();
    asked({ ok: true });
    await settled();
    expect(report.mock.calls).toEqual([['waiting']]);
    store.set({ files: [row({ transfer_id: 'new-transfer' })] });
    expect(await shown).toContain('data:image/jpeg');
    expect(report.mock.calls).toEqual([['waiting']]);
  });

  it('reports an open request as a wait, and tells a caller that joins later', async () => {
    const { resolver, store, locate } = setup({}, [row({ restore_requested_at: '2026-01-02T00:00:00Z' })]);
    locate.mockImplementationOnce(gone);
    const first = jest.fn();
    const second = jest.fn();
    const shown = resolver.resolve(ref, 20_000, first);
    await settled();
    void resolver.resolve(ref, 20_000, second);
    expect(first.mock.calls).toEqual([['waiting']]);
    expect(second.mock.calls).toEqual([['waiting']]);
    store.set({ files: [row({ transfer_id: 'new-transfer' })] });
    await shown;
  });

  it('reports a miss when the wait ends empty', async () => {
    const { resolver, locate } = setup({ restoreMs: 1 });
    locate.mockImplementation(gone);
    const report = jest.fn();
    expect(await resolver.resolve(ref, 20_000, report)).toBeNull();
    expect(report.mock.calls).toEqual([['waiting'], ['missed']]);
  });

  it('claims nothing when the request could not be made', async () => {
    const { resolver, locate } = setup({ restoreMs: 1, requestRestore: async () => ({ ok: false }) });
    locate.mockImplementation(gone);
    const report = jest.fn();
    expect(await resolver.resolve(ref, 20_000, report)).toBeNull();
    expect(report).not.toHaveBeenCalled();
  });

  it('gives up after 20 s', async () => {
    jest.useFakeTimers();
    try {
      const { resolver, locate } = setup();
      locate.mockImplementation(gone);
      let answer: string | null | undefined;
      void resolver.resolve(ref, 20_000).then((a) => (answer = a));
      await jest.advanceTimersByTimeAsync(19_999);
      expect(answer).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1);
      expect(answer).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops waiting for the upload on dispose', async () => {
    const { resolver, locate } = setup();
    locate.mockImplementation(gone);
    const shown = resolver.resolve(ref, 20_000);
    await settled();
    resolver.dispose();
    expect(await shown).toBeNull();
  });

  it('an export does not ask', async () => {
    const { resolver, locate, requestRestore } = setup();
    locate.mockImplementation(gone);
    expect(await resolver.resolve(ref)).toBeNull();
    expect(requestRestore).not.toHaveBeenCalled();
  });
});

describe('exporting a note', () => {
  it('embeds the pictures and names the file after the title', async () => {
    const out = await buildNoteExport(`# 제주 여행\n\n![cat](${ref})\n`, '기록', async () => 'data:image/png;base64,AAA', noCut);
    expect(out).not.toBeNull();
    expect(out!.text).toContain('data:image/png;base64,AAA');
    expect(out!.text).not.toContain('tarry-file:');
    expect(out!.fileName).toBe('제주 여행.md');
    expect(out!.missing).toBe(0);
  });

  it('reports a picture that could not be included', async () => {
    const out = await buildNoteExport(`# 제목\n![a](${ref})`, '기록', async () => null, noCut);
    expect(out!.missing).toBe(1);
    expect(out!.text).toContain('tarry-file:');
  });

  it('writes a cropped picture as its cut version, and leaves it out when it cannot be cut', async () => {
    const md = `# 제목\n![a|crop:10,0,50,50|320](${ref})`;
    const cut = jest.fn(async () => 'data:image/png;base64,CUT');
    const out = await buildNoteExport(md, '기록', async () => 'data:image/png;base64,ALL', cut);
    expect(cut).toHaveBeenCalledWith('data:image/png;base64,ALL', { x: 10, y: 0, w: 50, h: 50 });
    expect(out!.text).toContain('![a|320](data:image/png;base64,CUT)');
    const failed = await buildNoteExport(md, '기록', async () => 'data:image/png;base64,ALL', noCut);
    expect(failed!.missing).toBe(1);
    expect(failed!.text).not.toContain('ALL');
  });

  it('does nothing for an empty note', async () => {
    const resolve = jest.fn(async () => null);
    expect(await buildNoteExport('  \n', '기록', resolve, noCut)).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
  });
});
