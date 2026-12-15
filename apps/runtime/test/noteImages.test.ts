import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StorageUploader } from '../src/storage/relay.js';
import { callTool } from '../src/tools/handlers.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { makeToolContext, USER } from './helpers/tool-context.js';

const parse = (r: { text: string }) => JSON.parse(r.text);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function setup(over: { storage?: boolean; lang?: 'ko' | 'en' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tarry-noteimg-'));
  const work = join(root, 'work');
  const att = join(root, 'att');
  mkdirSync(join(work, 'out'), { recursive: true });
  mkdirSync(join(att, 'tid-1'), { recursive: true });
  writeFileSync(join(work, 'out', 'chart.png'), PNG);
  writeFileSync(join(work, '내 그림.jpg'), PNG);
  writeFileSync(join(work, 'notes.txt'), 'text');
  writeFileSync(join(att, 'tid-1', 'photo.webp'), PNG);
  writeFileSync(join(root, 'secret.png'), PNG);
  const uploads: { name: string; mime: string | null; size: number }[] = [];
  let n = 0;
  const uploader: StorageUploader = {
    async upload(bytes, name, mime) {
      uploads.push({ name, mime, size: bytes.length });
      return `00000000-0000-4000-8000-00000000000${++n}`;
    },
    async remove() {},
  };
  const db = new FakeSupabase();
  const t = makeToolContext(db, { attachmentsDir: att, workDir: work, ...(over.storage === false ? {} : { storage: uploader }), ...(over.lang ? { lang: over.lang } : {}) });
  return { ...t, db, root, work, att, uploads };
}
const rows = (db: FakeSupabase, table: string) => (db.tables[table] ?? []) as any[];

describe('save_note with pictures', () => {
  it('files a picture from the working folder into 저장소 and points the note at it', async () => {
    const { ctx, db, uploads } = setup();
    const r = await callTool(ctx, 'save_note', { content: '# 주간 보고\n\n![매출 그래프](out/chart.png)\n\n끝' });
    expect(r.isError).toBeUndefined();
    const out = parse(r);
    expect(out.pictures).toBe(1);
    expect(uploads).toEqual([{ name: 'chart.png', mime: 'image/png', size: PNG.length }]);
    const folder = rows(db, 'storage_folders').find((f) => f.name === '메모장 사진');
    expect(folder).toMatchObject({ user_id: USER, parent_id: null });
    const file = rows(db, 'storage_files')[0];
    expect(file).toMatchObject({ user_id: USER, folder_id: folder.id, file_name: 'chart.png', mime_type: 'image/png' });
    const note = rows(db, 'notepad_notes').find((x) => x.id === out.id);
    expect(note.content).toBe(`# 주간 보고\n\n![매출 그래프](tarry-file:${file.id})\n\n끝`);
  });

  it('takes a picture the user attached, a path with spaces, and stores a repeated picture once', async () => {
    const { ctx, db, att, uploads } = setup();
    const photo = join(att, 'tid-1', 'photo.webp');
    const r = await callTool(ctx, 'save_note', { content: `# 사진\n\n![](${photo})\n\n![a](<내 그림.jpg>)\n\n![b](%EB%82%B4%20%EA%B7%B8%EB%A6%BC.jpg)\n\n![again](${photo})` });
    expect(r.isError).toBeUndefined();
    expect(uploads.map((u) => u.name).sort()).toEqual(['photo.webp', '내 그림.jpg', '내 그림.jpg']);
    const note = rows(db, 'notepad_notes').at(-1).content as string;
    expect(note).not.toContain(att);
    expect(note.match(/tarry-file:/g)).toHaveLength(4);
    // no description given: the file name stands in
    expect(note).toContain('![photo.webp](tarry-file:');
    const first = /!\[photo\.webp\]\((tarry-file:[^)]+)\)/.exec(note)![1];
    expect(note).toContain(`![again](${first})`);
  });

  it('uses the folder under its old name when that is the one there', async () => {
    const { ctx, db } = setup();
    db.seed('storage_folders', [{ id: 'old', user_id: USER, name: '기록 사진', parent_id: null }]);
    await callTool(ctx, 'save_note', { content: '# a\n\n![x](out/chart.png)' });
    expect(rows(db, 'storage_folders')).toHaveLength(1);
    expect(rows(db, 'storage_files')[0].folder_id).toBe('old');
  });

  it('names the folder in the user language', async () => {
    const { ctx, db } = setup({ lang: 'en' });
    await callTool(ctx, 'save_note', { content: '# a\n\n![x](out/chart.png)' });
    expect(rows(db, 'storage_folders').map((f) => f.name)).toEqual(['Note pictures']);
  });

  it('leaves references and web pictures as written, and says which web pictures will not show', async () => {
    const { ctx, db, uploads } = setup();
    const content = '# a\n\n![kept](tarry-file:11111111-1111-4111-8111-111111111111)\n\n![web](https://example.com/a.png)';
    const out = parse(await callTool(ctx, 'save_note', { content }));
    expect(uploads).toHaveLength(0);
    expect(out.not_shown).toEqual(['https://example.com/a.png']);
    expect(out.pictures).toBeUndefined();
    expect(rows(db, 'notepad_notes').at(-1).content).toBe(content);
  });

  it('refuses a path outside the allowed folders, a missing file and a file that is not a picture, and saves nothing', async () => {
    const { ctx, db, root, uploads } = setup();
    const before = rows(db, 'notepad_notes').length;
    for (const target of [join(root, 'secret.png'), '../secret.png', 'out/none.png', 'notes.txt']) {
      const r = await callTool(ctx, 'save_note', { content: `# a\n\n![ok](out/chart.png)\n\n![x](${target})` });
      expect(r.isError, target).toBe(true);
      expect(r.text).toContain(target);
    }
    expect(uploads).toHaveLength(0);
    expect(rows(db, 'storage_files')).toHaveLength(0);
    expect(rows(db, 'notepad_notes')).toHaveLength(before);
  });

  it('says storage is not available instead of writing a note with broken pictures', async () => {
    const { ctx, db } = setup({ storage: false });
    const before = rows(db, 'notepad_notes').length;
    expect((await callTool(ctx, 'save_note', { content: '# a\n\n![x](out/chart.png)' })).isError).toBe(true);
    expect(rows(db, 'notepad_notes')).toHaveLength(before);
    // a note without pictures still saves
    expect((await callTool(ctx, 'save_note', { content: '# 글만' })).isError).toBeUndefined();
  });

  it('takes the filed pictures back out when the note itself cannot be saved', async () => {
    const { ctx, db } = setup();
    db.injectError = (table) => (table === 'notepad_notes' ? { message: 'down' } : null);
    const r = await callTool(ctx, 'save_note', { content: '# a\n\n![x](out/chart.png)' });
    expect(r.isError).toBe(true);
    expect(rows(db, 'storage_files')).toHaveLength(0);
  });
});
