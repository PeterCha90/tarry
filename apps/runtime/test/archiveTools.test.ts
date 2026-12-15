import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nullLogger } from '../src/log.js';
import { callTool } from '../src/tools/handlers.js';
import { ARCHIVE_TEXT_CHARS, NOTE_MAX_CHARS } from '../src/tools/archive.js';
import { WikiService } from '../src/wiki/service.js';
import { WikiStore } from '../src/wiki/store.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { makeToolContext, USER } from './helpers/tool-context.js';

const TID = '55555555-5555-4555-8555-555555555555';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'tarry-arch-'));
  const attachmentsDir = join(root, 'att');
  const downloadsDir = join(root, 'dl');
  mkdirSync(join(attachmentsDir, TID), { recursive: true });
  mkdirSync(downloadsDir);
  writeFileSync(join(attachmentsDir, TID, '메뉴.txt'), '김치찌개 5000원');
  const db = new FakeSupabase();
  db.seed('conversations', [{ id: 'cn', user_id: USER, kind: 'notes' }, { id: 'cc', user_id: USER, kind: 'chat' }]);
  db.seed('messages', [
    { id: 'm1', user_id: USER, conversation_id: 'cn', role: 'user', content: '이번 주말 이마트에서 장보기', created_at: '2026-12-10T01:00:00.000Z', attachment_transfer_ids: [TID] },
    { id: 'm2', user_id: USER, conversation_id: 'cn', role: 'user', content: '치과 예약 15일', created_at: '2026-12-11T01:00:00.000Z', attachment_transfer_ids: [] },
    { id: 'c1', user_id: USER, conversation_id: 'cc', role: 'user', content: '이마트 얘기 (일반 대화)', created_at: '2026-12-11T05:00:00.000Z' },
    { id: 'x1', user_id: 'other', conversation_id: 'cn', role: 'user', content: '이마트 남의 것', created_at: '2026-12-11T06:00:00.000Z' },
  ]);
  db.seed('notepad_notes', [
    { id: 'j1', user_id: USER, content: `이마트 영수증 정리 ${'가'.repeat(30_000)}`, updated_at: '2026-12-09T01:00:00.000Z', created_at: '2026-12-01T01:00:00.000Z' },
    { id: 'jx', user_id: 'other', content: '이마트 남의 기록', updated_at: '2026-12-12T01:00:00.000Z' },
  ]);
  db.seed('storage_folders', [{ id: 'f1', user_id: USER, name: '문서' }]);
  db.seed('storage_files', [
    { id: 's1', user_id: USER, folder_id: 'f1', transfer_id: TID, file_name: '메뉴.txt', mime_type: 'text/plain', size: 20, updated_at: '2026-12-08T01:00:00.000Z', created_at: '2026-12-08T01:00:00.000Z' },
    { id: 's2', user_id: USER, folder_id: null, transfer_id: '66666666-6666-4666-8666-666666666666', file_name: '사진.png', mime_type: 'image/png', size: 5, updated_at: '2026-12-07T01:00:00.000Z', created_at: '2026-12-07T01:00:00.000Z' },
  ]);
  const store = new WikiStore(join(root, 'wiki'), nullLogger);
  const memory = { deviceMemoryEnabled: true, deletePage: async () => {} };
  const wiki = new WikiService({ store, memory: memory as never, log: nullLogger });
  const t = makeToolContext(db, { attachmentsDir, downloadsDir, wiki });
  return { ...t, store, memory, root };
}
const parse = (r: { text: string }) => JSON.parse(r.text);

describe('search_archive', () => {
  it('lists the newest items of all three kinds, only the user\'s own and only from the notes conversation', async () => {
    const { ctx } = setup();
    const r = await callTool(ctx, 'search_archive', {});
    expect(r.isError).toBeUndefined();
    const items = parse(r).items;
    expect(items.map((i: any) => i.id)).toEqual(['m2', 'm1', 'j1', 's1', 's2']);
    expect(items[0]).toMatchObject({ kind: 'memo', title: '치과 예약 15일', date: '2026-12-11T01:00:00.000Z' });
    expect(items.find((i: any) => i.id === 's1')).toMatchObject({ kind: 'file', title: '메뉴.txt' });
    expect(items.find((i: any) => i.id === 's1').snippet).toContain('문서/');
  });

  it('finds by words, by kind, and keeps the limit', async () => {
    const { ctx } = setup();
    const r = parse(await callTool(ctx, 'search_archive', { query: '이마트' }));
    expect(r.items.map((i: any) => i.id)).toEqual(['m1', 'j1']);
    expect(r.items[0].snippet).toContain('이마트');
    expect(parse(await callTool(ctx, 'search_archive', { query: '메뉴', kind: 'file' })).items.map((i: any) => i.id)).toEqual(['s1']);
    expect(parse(await callTool(ctx, 'search_archive', { kind: 'memo', limit: 1 })).items).toHaveLength(1);
    // all words must be there; with no such item the longest word alone is tried
    expect(parse(await callTool(ctx, 'search_archive', { query: '치과 장보기', kind: 'memo' })).items.map((i: any) => i.id)).toEqual(['m1']);
    // wildcards are plain characters
    expect(parse(await callTool(ctx, 'search_archive', { query: '%' })).items).toEqual([]);
    expect((await callTool(ctx, 'search_archive', { limit: 0 })).isError).toBe(true);
  });
});

describe('read_archive_item', () => {
  it('reads a memo with its attachment names', async () => {
    const { ctx } = setup();
    const r = parse(await callTool(ctx, 'read_archive_item', { kind: 'memo', id: 'm1' }));
    expect(r).toMatchObject({ id: 'm1', kind: 'memo', text: '이번 주말 이마트에서 장보기', truncated: false, attachments: ['메뉴.txt'] });
  });

  it('caps a long journal entry and says so', async () => {
    const { ctx } = setup();
    const r = parse(await callTool(ctx, 'read_archive_item', { kind: 'journal', id: 'j1' }));
    expect(r.truncated).toBe(true);
    expect(r.text).toHaveLength(ARCHIVE_TEXT_CHARS);
    expect(r.total_chars).toBeGreaterThan(30_000);
  });

  it('reads a text file from the PC copy, and gives only metadata for the rest', async () => {
    const { ctx } = setup();
    const f = parse(await callTool(ctx, 'read_archive_item', { kind: 'file', id: 's1' }));
    expect(f).toMatchObject({ name: '메뉴.txt', folder: '문서', text_available: true, text: '김치찌개 5000원' });
    const p = parse(await callTool(ctx, 'read_archive_item', { kind: 'file', id: 's2' }));
    expect(p).toMatchObject({ name: '사진.png', text_available: false });
  });

  it('does not read other people\'s items, ordinary chat messages, or unknown ids', async () => {
    const { ctx } = setup();
    for (const [kind, id] of [['memo', 'x1'], ['memo', 'c1'], ['journal', 'jx'], ['file', 'nope'], ['memo', "' or 1=1"]]) {
      const r = await callTool(ctx, 'read_archive_item', { kind, id });
      expect(r.isError, `${kind} ${id}`).toBe(true);
    }
  });
});

describe('search_wiki and read_wiki_page', () => {
  it('search the knowledge graph and read a page with its links', async () => {
    const { ctx, store } = setup();
    await store.put({ id: 'topics/이마트', kind: 'topic', topicKind: 'place', title: '이마트' }, '# 이마트\n\n> 장보는 곳\n\n## 나온 곳\n- [[sources/memo/m1|장보기]]\n');
    await store.put({ id: 'sources/memo/m1', kind: 'memo', title: '장보기' }, '# 장보기\n\n> 주말\n\n본문\n\n## 관련\n- [[topics/이마트|이마트]]\n');
    const s = parse(await callTool(ctx, 'search_wiki', { query: '이마트' }));
    expect(s.nodes.map((n: any) => n.id)).toContain('topics/이마트');
    const p = parse(await callTool(ctx, 'read_wiki_page', { id: 'topics/이마트' }));
    expect(p).toMatchObject({ id: 'topics/이마트', kind: 'topic' });
    // the agent gets the whole page text
    expect(p.body).toContain('# 이마트');
    expect(p.body).toContain('나온 곳');
    expect(p.backlinks.map((n: any) => n.id)).toEqual(['sources/memo/m1']);
    expect((await callTool(ctx, 'read_wiki_page', { id: 'topics/없음' })).isError).toBe(true);
    expect((await callTool(ctx, 'read_wiki_page', { id: '../../etc/passwd' })).isError).toBe(true);
  });

  it('say so when the wiki is off or missing', async () => {
    const { ctx, memory } = setup();
    memory.deviceMemoryEnabled = false;
    expect((await callTool(ctx, 'search_wiki', { query: 'x' })).isError).toBe(true);
    expect((await callTool({ ...ctx, wiki: undefined }, 'read_wiki_page', { id: 'topics/x' })).isError).toBe(true);
  });
});

describe('archive wording', () => {
  it('calls the journal kind 메모장 and the memo kind earlier memos in what the agent reads', async () => {
    const { archiveTools } = await import('../src/tools/archive.js');
    const { buildSystemPrompt } = await import('../src/engines/prompt.js');
    const text = archiveTools.map((t) => t.description).join('\n');
    expect(text).toContain('메모장');
    expect(text).toContain('예전에 남긴 메모');
    expect(text).not.toContain('기록(일지)');
    const prompt = buildSystemPrompt({ agentName: '태리', now: new Date(), timezone: 'Asia/Seoul' } as never);
    expect(prompt).toContain('메모장');
    expect(prompt).toContain('예전에 남긴 메모');
    expect(prompt).not.toContain('기록(일지)');
  });
});

describe('save_note', () => {
  it('makes a new 메모장 note for this user and says what it made', async () => {
    const { ctx, db } = setup();
    const before = db.tables.notepad_notes!.length;
    const r = await callTool(ctx, 'save_note', { content: '# 장보기 정리\n\n- 우유\n- 계란' });
    expect(r.isError).toBeUndefined();
    const out = parse(r);
    expect(out).toMatchObject({ kind: 'journal', title: '장보기 정리', chars: 19 });
    expect(db.tables.notepad_notes).toHaveLength(before + 1);
    const row = db.tables.notepad_notes!.find((n: any) => n.id === out.id);
    expect(row).toMatchObject({ user_id: USER, content: '# 장보기 정리\n\n- 우유\n- 계란' });
    // the existing notes are untouched
    expect(db.tables.notepad_notes!.find((n: any) => n.id === 'j1')?.content).toMatch(/^이마트 영수증 정리/);
    // and the new note is found like any other
    expect(parse(await callTool(ctx, 'search_archive', { query: '장보기 정리', kind: 'journal' })).items.map((i: any) => i.id)).toEqual([out.id]);
  });

  it('refuses an empty note and one over the notepad cap', async () => {
    const { ctx, db } = setup();
    const before = db.tables.notepad_notes!.length;
    expect((await callTool(ctx, 'save_note', { content: '   ' })).isError).toBe(true);
    expect((await callTool(ctx, 'save_note', { content: 'a'.repeat(NOTE_MAX_CHARS + 1) })).isError).toBe(true);
    expect(db.tables.notepad_notes).toHaveLength(before);
  });

  it('says so when the database refuses', async () => {
    const { ctx, db } = setup();
    db.injectError = (table) => (table === 'notepad_notes' ? { message: 'down' } : null);
    const r = await callTool(ctx, 'save_note', { content: '# 제목' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('down');
  });
});

describe('update_note', () => {
  const seedShort = (db: FakeSupabase) => db.seed('notepad_notes', [{ id: 'j2', user_id: USER, content: '# 장보기\n\n- 우유\n- 계란', updated_at: '2026-12-13T01:00:00.000Z', created_at: '2026-12-13T01:00:00.000Z' }]);
  const text = (db: FakeSupabase, id: string) => db.tables.notepad_notes!.find((n: any) => n.id === id)?.content;

  it('adds to the end of an existing note without making a new one', async () => {
    const { ctx, db } = setup();
    seedShort(db);
    const before = db.tables.notepad_notes!.length;
    const r = await callTool(ctx, 'update_note', { id: 'j2', append: '- 식빵' });
    expect(r.isError).toBeUndefined();
    expect(parse(r)).toMatchObject({ id: 'j2', kind: 'journal', title: '장보기' });
    expect(text(db, 'j2')).toBe('# 장보기\n\n- 우유\n- 계란\n\n- 식빵');
    expect(db.tables.notepad_notes).toHaveLength(before);
  });

  it('replaces one stretch of text, and only when it points at one place', async () => {
    const { ctx, db } = setup();
    seedShort(db);
    expect((await callTool(ctx, 'update_note', { id: 'j2', old_text: '- 계란', new_text: '- 계란 30구' })).isError).toBeUndefined();
    expect(text(db, 'j2')).toBe('# 장보기\n\n- 우유\n- 계란 30구');
    expect((await callTool(ctx, 'update_note', { id: 'j2', old_text: '- ', new_text: '* ' })).isError).toBe(true);
    expect((await callTool(ctx, 'update_note', { id: 'j2', old_text: '없는 글', new_text: 'x' })).isError).toBe(true);
    expect(text(db, 'j2')).toBe('# 장보기\n\n- 우유\n- 계란 30구');
    // an empty new_text removes the stretch
    expect((await callTool(ctx, 'update_note', { id: 'j2', old_text: '\n- 우유', new_text: '' })).isError).toBeUndefined();
    expect(text(db, 'j2')).toBe('# 장보기\n\n- 계란 30구');
  });

  it('replaces a short note whole, but never a long one it only read the start of', async () => {
    const { ctx, db } = setup();
    seedShort(db);
    expect((await callTool(ctx, 'update_note', { id: 'j2', content: '# 새 제목\n\n본문' })).isError).toBeUndefined();
    expect(text(db, 'j2')).toBe('# 새 제목\n\n본문');
    const long = text(db, 'j1');
    expect(long.length).toBeGreaterThan(ARCHIVE_TEXT_CHARS);
    expect((await callTool(ctx, 'update_note', { id: 'j1', content: '# 짧게' })).isError).toBe(true);
    expect(text(db, 'j1')).toBe(long);
    // the long one can still be added to
    expect((await callTool(ctx, 'update_note', { id: 'j1', append: '끝에 한 줄' })).isError).toBeUndefined();
    expect(text(db, 'j1')).toBe(`${long}\n\n끝에 한 줄`);
  });

  it('wants exactly one way of changing, and only touches the user\'s own notes', async () => {
    const { ctx, db } = setup();
    seedShort(db);
    expect((await callTool(ctx, 'update_note', { id: 'j2' })).isError).toBe(true);
    expect((await callTool(ctx, 'update_note', { id: 'j2', append: 'a', content: 'b' })).isError).toBe(true);
    expect((await callTool(ctx, 'update_note', { id: 'j2', old_text: '우유' })).isError).toBe(true);
    expect((await callTool(ctx, 'update_note', { id: 'jx', append: 'a' })).isError).toBe(true);
    expect((await callTool(ctx, 'update_note', { id: 'nope', append: 'a' })).isError).toBe(true);
    expect(text(db, 'jx')).toBe('이마트 남의 기록');
    expect(text(db, 'j2')).toBe('# 장보기\n\n- 우유\n- 계란');
  });

  it('says so when the database refuses', async () => {
    const { ctx, db } = setup();
    seedShort(db);
    let calls = 0;
    db.injectError = (table) => (table === 'notepad_notes' && ++calls > 1 ? { message: 'down' } : null);
    const r = await callTool(ctx, 'update_note', { id: 'j2', append: 'a' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('down');
  });
});
