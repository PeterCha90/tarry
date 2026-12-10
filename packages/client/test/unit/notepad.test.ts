import { describe, expect, it } from 'vitest';
import { NOTEPAD_MAX_CHARS, createNotepadApi } from '../../src/notepad.js';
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
  it('takes the first line with text as the title and the next ones as the preview, without Markdown marks', async () => {
    const { noteHeadLines } = await import('../../src/notepad.js');
    expect(noteHeadLines('# 장보기\n\n- [ ] **우유**\n- 달걀 `두 판`\n> 메모')).toEqual({ title: '장보기', preview: '우유 달걀 두 판' });
    expect(noteHeadLines('---\n```ts\n1. 첫째\n[링크](https://example.com) 보기')).toEqual({ title: '첫째', preview: '링크 보기' });
    expect(noteHeadLines('\\# 제목 아님')).toEqual({ title: '# 제목 아님', preview: '' });
    expect(noteHeadLines('  \n')).toEqual({ title: '', preview: '' });
  });
});
