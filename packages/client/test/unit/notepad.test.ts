import { describe, expect, it } from 'vitest';
import { NOTEPAD_MAX_CHARS, createNotepadApi, embedNoteImages, noteFileName, noteImageFileId, noteImageRefs, noteImageSrc, noteImageUses } from '../../src/notepad.js';
import { describeError } from '../../src/errors.js';
import { invalidationKeysFor, qk } from '../../src/react/keys.js';
import { WATCHED_TABLES } from '../../src/realtime.js';
import { fakeSupabase, makeCtx, op } from '../helpers/fake-supabase.js';

const ROW = {
  id: 'n1',
  user_id: 'user-1',
  content: 'hello',
  head: 'hello',
  created_at: '2026-12-10T00:00:00Z',
  updated_at: '2026-12-10T01:00:00Z',
};

describe('notepad api (메모장)', () => {
  it('lists heads only, newest updated first, mapped to camelCase', async () => {
    const fake = fakeSupabase(() => ({ data: [{ id: 'n1', head: 'hi', created_at: 'c', updated_at: 'u' }] }));
    const api = createNotepadApi(makeCtx(fake));
    expect(await api.list()).toEqual([{ id: 'n1', head: 'hi', createdAt: 'c', updatedAt: 'u' }]);
    expect(fake.calls[0]!.name).toBe('notepad_notes');
    expect(op(fake.calls[0]!, 'select')).toEqual(['id, head, created_at, updated_at']);
    expect(op(fake.calls[0]!, 'order')).toEqual(['updated_at', { ascending: false }]);
  });

  it('pictureFileIds gives each file any note shows once, lowercase', async () => {
    const id = 'abcdef01-2345-4678-9abc-def012345678';
    const fake = fakeSupabase(() => ({
      data: [
        { id: 'n1', content: `![a](tarry-file:${id})` },
        { id: 'n2', content: `![b](tarry-file:${id.toUpperCase()})` },
      ],
    }));
    expect(await createNotepadApi(makeCtx(fake)).pictureFileIds()).toEqual([id]);
    expect(op(fake.calls[0]!, 'select')).toEqual(['id, content']);
    expect(op(fake.calls[0]!, 'like')).toEqual(['content', '%tarry-file:%']);
    expect(op(fake.calls[0]!, 'order')).toEqual(['id']);
    expect(op(fake.calls[0]!, 'range')).toEqual([0, 999]);
  });

  it('get returns the full note, or null when it is missing', async () => {
    const fake = fakeSupabase((c) => (op(c, 'eq')?.[1] === 'n1' ? { data: ROW } : undefined));
    const api = createNotepadApi(makeCtx(fake));
    expect(await api.get('n1')).toEqual({
      id: 'n1',
      head: 'hello',
      content: 'hello',
      createdAt: ROW.created_at,
      updatedAt: ROW.updated_at,
    });
    expect(await api.get('gone')).toBeNull();
  });

  it('create inserts for the user, defaults to empty content and returns the stored row', async () => {
    const fake = fakeSupabase((c) => (op(c, 'insert') ? { data: { ...ROW, ...(op(c, 'insert')![0] as object) } } : undefined));
    const api = createNotepadApi(makeCtx(fake));
    const note = await api.create();
    expect(op(fake.calls[0]!, 'insert')![0]).toMatchObject({ user_id: 'user-1', content: '' });
    expect(note.content).toBe('');
    await api.create('# 제목');
    expect(op(fake.calls[1]!, 'insert')![0]).toMatchObject({ content: '# 제목' });
  });

  it('update replaces the content of that note and returns the stored row', async () => {
    const fake = fakeSupabase(() => ({ data: { ...ROW, content: 'new', head: 'new' } }));
    const api = createNotepadApi(makeCtx(fake));
    const note = await api.update('n1', 'new');
    expect(op(fake.calls[0]!, 'update')).toEqual([{ content: 'new' }]);
    expect(op(fake.calls[0]!, 'eq')).toEqual(['id', 'n1']);
    expect(note).toMatchObject({ id: 'n1', content: 'new', head: 'new' });
  });

  it('update of a deleted note fails with note_not_found, apart from other failures', async () => {
    const api = createNotepadApi(makeCtx(fakeSupabase(() => ({ data: null }))));
    const err = await api.update('gone', 'x').catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'TarryError', code: 'note_not_found' });
    expect(describeError(err, 'en')).toContain('could not be found');

    const down = createNotepadApi(makeCtx(fakeSupabase(() => ({ error: { message: 'Failed to fetch' } }))));
    await expect(down.update('n1', 'x')).rejects.toMatchObject({ code: 'unknown' });
  });

  it('refuses a note over the length cap before calling the server, counting characters not UTF-16 units', async () => {
    const fake = fakeSupabase(() => ({ data: ROW }));
    const api = createNotepadApi(makeCtx(fake));
    await expect(api.create('x'.repeat(NOTEPAD_MAX_CHARS + 1))).rejects.toMatchObject({ code: 'validation' });
    await expect(api.update('n1', 'x'.repeat(NOTEPAD_MAX_CHARS + 1))).rejects.toMatchObject({ code: 'validation' });
    expect(fake.calls).toHaveLength(0);
    // 100001 emoji are 200002 UTF-16 units but only 100001 characters, which the database accepts
    await expect(api.update('n1', '😀'.repeat(100001))).resolves.toBeDefined();
    await expect(api.update('n1', 'x'.repeat(NOTEPAD_MAX_CHARS))).resolves.toBeDefined();
  });

  it('remove deletes by id', async () => {
    const fake = fakeSupabase();
    await createNotepadApi(makeCtx(fake)).remove('n1');
    expect(fake.calls[0]!.name).toBe('notepad_notes');
    expect(fake.calls[0]!.ops.map((o) => o.m)).toEqual(['delete', 'eq']);
    expect(op(fake.calls[0]!, 'eq')).toEqual(['id', 'n1']);
  });

  it('is watched in realtime and invalidates the notepad cache group', () => {
    expect(WATCHED_TABLES).toContain('notepad_notes');
    expect(invalidationKeysFor('notepad_notes')).toEqual([qk.notepad]);
    expect(qk.notepadList.slice(0, 2)).toEqual(qk.notepad);
  });
});

describe('noteHeadLines', () => {
  it('drops the <u> tags an underline is saved as', async () => {
    const { noteHeadLines } = await import('../../src/notepad.js');
    expect(noteHeadLines('<u>제목</u>\n**`코드`** <U>밑줄</U>')).toEqual({ title: '제목', preview: '코드 밑줄' });
  });

  it('takes the first line with text as the title and the next ones as the preview, without Markdown marks', async () => {
    const { noteHeadLines } = await import('../../src/notepad.js');
    expect(noteHeadLines('# 장보기\n\n- [ ] **우유**\n- 달걀 `두 판`\n> 메모')).toEqual({ title: '장보기', preview: '우유 달걀 두 판' });
    expect(noteHeadLines('---\n```ts\n1. 첫째\n[링크](https://example.com) 보기')).toEqual({ title: '첫째', preview: '링크 보기' });
    expect(noteHeadLines('> [!toggle]- **준비물**\n> 여권\n> > [!toggle]+ 약\n> > 멀미약')).toEqual({ title: '준비물', preview: '여권 약' });
    expect(noteHeadLines('\\# 제목 아님')).toEqual({ title: '# 제목 아님', preview: '' });
    expect(noteHeadLines('  \n')).toEqual({ title: '', preview: '' });
    expect(noteHeadLines('\n\n&nbsp;\n\n첫 줄\n\n<div style="break-after: page"></div>\n\n둘째')).toEqual({ title: '첫 줄', preview: '둘째' });
  });

  it('leaves pictures out: a line of pictures alone is not the title', async () => {
    const { noteHeadLines } = await import('../../src/notepad.js');
    expect(noteHeadLines('![shot.png](tarry-file:1)\n\n# 여행 ![a](tarry-file:2)\n본문')).toEqual({ title: '여행', preview: '본문' });
  });
});

describe('picture references in a note', () => {
  const id = '0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0b';

  it('writes and reads a reference to a storage file', () => {
    expect(noteImageSrc(id)).toBe(`tarry-file:${id}`);
    expect(noteImageFileId(`tarry-file:${id}`)).toBe(id);
    expect(noteImageFileId(`tarry-file:${id.toUpperCase()}`)).toBe(id);
    expect(noteImageFileId('tarry-file:nope')).toBeNull();
    expect(noteImageFileId('https://example.com/a.png')).toBeNull();
  });

  it('finds every reference in the Markdown once, in order', () => {
    const other = '11111111-2222-4333-8444-555555555555';
    const md = `# t\n\n![a [x\\] b](tarry-file:${id})\n\ntext ![two](tarry-file:${other} "title") and again ![a](tarry-file:${id})\n\n![web](https://example.com/x.png) [link](tarry-file:${other})`;
    expect(noteImageRefs(md)).toEqual([`tarry-file:${id}`, `tarry-file:${other}`]);
    expect(noteImageRefs('no pictures')).toEqual([]);
  });
});

describe('a note as a file', () => {
  const a = 'tarry-file:0f1e2d3c-4b5a-4978-8a6b-5c4d3e2f1a0b';
  const b = 'tarry-file:11111111-2222-4333-8444-555555555555';

  it('writes the pictures it was given into the text and names the ones it was not', () => {
    const md = `![one](${a})\n\n![two](${b} "t") ![one again](${a})\n\n[a link](${a})`;
    const res = embedNoteImages(md, new Map([[a, 'data:image/png;base64,AAAA']]));
    expect(res.markdown).toBe(`![one](data:image/png;base64,AAAA)\n\n![two](${b} "t") ![one again](data:image/png;base64,AAAA)\n\n[a link](${a})`);
    expect(res.missing).toEqual([b]);
  });

  it('drops the tags of the highlighter from a title', async () => {
    const { noteHeadLines } = await import('../../src/notepad.js');
    expect(noteHeadLines('# <mark class="green">제목</mark>\n<mark>본문</mark>')).toEqual({ title: '제목', preview: '본문' });
  });

  it('shows a table in the preview as the words in it', async () => {
    const { noteHeadLines } = await import('../../src/notepad.js');
    expect(noteHeadLines('# 일정\n\n| 시점 | 내용 |\n| --- | :-: |\n| **11월** | 발표 |')).toEqual({ title: '일정', preview: '시점 내용 11월 발표' });
  });

  it('a cropped picture is its own entry, and the file gets the cut one without the crop in its name', () => {
    const a = noteImageSrc('11111111-1111-4111-8111-111111111111');
    const md = `![cat](${a}) ![cat|crop:10,0,80.5,50|320](${a}) ![cat|crop:10,0,80.5,50](${a} "t")`;
    const uses = noteImageUses(md);
    expect(uses.map((u) => u.crop)).toEqual([null, { x: 10, y: 0, w: 80.5, h: 50 }]);
    expect(uses[0]!.key).toBe(a);
    const res = embedNoteImages(md, new Map([[uses[0]!.key, 'data:whole'], [uses[1]!.key, 'data:cut']]));
    expect(res.markdown).toBe('![cat](data:whole) ![cat|320](data:cut) ![cat](data:cut "t")');
    // the whole picture is never written where only a part was meant to show
    expect(embedNoteImages(md, new Map([[a, 'data:whole']])).missing).toEqual([a]);
    expect(noteImageUses(`![x|crop:60,0,80,50](${a})`)[0]!.crop).toBeNull();
  });

  it('names the file after the first line, without characters a file system refuses', () => {
    expect(noteFileName('# 여행: 도쿄/오사카 "2026"?\n\nbody', '기록')).toBe('여행 도쿄 오사카 2026.md');
    expect(noteFileName('\n\n', '기록')).toBe('기록.md');
    expect(noteFileName('- [ ] todo list.', 'Note')).toBe('todo list.md');
    expect(noteFileName('x'.repeat(200), 'Note')).toBe(`${'x'.repeat(80)}.md`);
  });
});
