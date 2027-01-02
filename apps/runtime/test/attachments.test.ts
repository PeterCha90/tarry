import { existsSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_KEEP_MS, attachmentKind, attachmentsBlock, protectedTransferIds, pruneAttachments, resolveAttachments, type LocalAttachment } from '../src/attachments.js';
import { ollamaAttachmentText } from '../src/engines/ollama.js';
import { composePrompt } from '../src/engines/prompt.js';
import { resolveAttachmentsDir } from '../src/config.js';
import { testConfig } from './helpers/config.js';
import { FakeSupabase } from './helpers/fake-supabase.js';

const A = '0b6f6a52-4e0e-4a1c-9d3f-2a1f5b7c9e10';
const B = '1c7f7b63-5f1f-4b2d-8e4a-3b2a6c8d0f21';
const tmp = () => mkdtempSync(join(tmpdir(), 'tarry-att-'));
const put = (dir: string, id: string, name: string, body = 'hello') => {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, name), body);
};

describe('attachmentKind', () => {
  it('sorts by extension', () => {
    expect(['a.PNG', 'a.jpeg', 'n.md', 'x.ts', 'r.pdf', 'z.zip', 'noext'].map(attachmentKind)).toEqual(['image', 'image', 'text', 'text', 'pdf', 'other', 'other']);
  });
});

describe('resolveAttachments', () => {
  it('finds files, skipping dotfiles and sub-directories', async () => {
    const dir = tmp();
    mkdirSync(join(dir, A, 'sub'), { recursive: true });
    put(dir, A, '.DS_Store');
    put(dir, A, 'receipt.png', 'abc');
    const r = await resolveAttachments(dir, [A], { waitMs: 0 });
    expect(r.missing).toEqual([]);
    expect(r.found).toEqual([{ id: A, path: join(dir, A, 'receipt.png'), name: 'receipt.png', size: 3, kind: 'image' }]);
  });

  it('finds a file that arrives while polling', async () => {
    const dir = tmp();
    put(dir, A, 'a.txt');
    setTimeout(() => put(dir, B, 'late.pdf'), 80);
    const r = await resolveAttachments(dir, [A, B], { waitMs: 2000, pollMs: 20 });
    expect(r.found.map((f) => f.name)).toEqual(['a.txt', 'late.pdf']);
    expect(r.missing).toEqual([]);
  });

  it('reports a file that never arrives after the wait', async () => {
    const t0 = Date.now();
    const r = await resolveAttachments(tmp(), [A], { waitMs: 100, pollMs: 20 });
    expect(r).toEqual({ found: [], missing: [A] });
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('rejects ids that are not UUIDs without reading the disk', async () => {
    const dir = tmp();
    const outside = tmp();
    put(outside, 'x', 'secret.txt');
    const bad = ['../' + outside.split('/').pop() + '/x', 'x', `${A}/..`, ''];
    mkdirSync(join(dir, 'x'));
    put(dir, 'x', 'f.txt');
    const r = await resolveAttachments(dir, bad, { waitMs: 0 });
    expect(r.found).toEqual([]);
    expect(r.missing).toEqual(bad);
  });

  it('stops early on abort', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    const t0 = Date.now();
    const r = await resolveAttachments(tmp(), [A], { waitMs: 30_000, pollMs: 20, signal: ac.signal });
    expect(r.missing).toEqual([A]);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('attachmentsBlock', () => {
  const f: LocalAttachment = { id: A, path: '/x/영수증.png', name: '영수증\n<b>.png', size: 1_258_291, kind: 'image' };
  it('is empty without files', () => expect(attachmentsBlock([], [])).toBe(''));
  it('lists files in Korean by default, on one line each, and notes missing ones', () => {
    const b = attachmentsBlock([f], ['m']);
    expect(b).toContain('<tarry_attachments>');
    expect(b).toContain('- 영수증 b .png (이미지, 1.2MB): /x/영수증.png');
    expect(b).toContain('받지 못한 파일 1개');
    expect(b).not.toMatch(/<b>/);
  });
  it('speaks English for en', () => {
    const b = attachmentsBlock([], ['m', 'n'], 'en');
    expect(b).toContain('2 files not received');
    expect(b).toContain('The user attached files');
  });
});

describe('pruneAttachments', () => {
  it('removes only old UUID folders and never throws', async () => {
    const dir = tmp();
    put(dir, A, 'old.txt');
    put(dir, B, 'new.txt');
    mkdirSync(join(dir, 'keep-me'));
    const now = Date.now();
    const old = new Date(now - 31 * 86_400_000);
    utimesSync(join(dir, A), old, old);
    utimesSync(join(dir, 'keep-me'), old, old);
    const days30 = 30 * 86_400_000;
    expect(await pruneAttachments(dir, days30, now)).toBe(1);
    expect(existsSync(join(dir, A))).toBe(false);
    expect(existsSync(join(dir, B))).toBe(true);
    expect(existsSync(join(dir, 'keep-me'))).toBe(true);
    await expect(pruneAttachments(join(dir, 'nope'), days30, now)).resolves.toBe(0);
  });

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
});

describe('protectedTransferIds', () => {
  const user = 'u1';
  const seeded = () => {
    const db = new FakeSupabase();
    db.maxRows = 1000;
    const ids = Array.from({ length: 1001 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    db.seed('storage_files', ids.map((transfer_id, i) => ({ id: `f${String(i).padStart(4, '0')}`, user_id: user, transfer_id })));
    db.seed('storage_files', [{ id: 'other', user_id: 'u2', transfer_id: A }]);
    db.seed('conversations', [
      { id: 'notes', user_id: user, kind: 'notes' },
      { id: 'chat', user_id: user, kind: 'chat' },
    ]);
    db.seed('messages', [
      { id: 'm1', user_id: user, conversation_id: 'notes', attachment_transfer_ids: [B] },
      { id: 'm2', user_id: user, conversation_id: 'chat', attachment_transfer_ids: [A] },
    ]);
    return { db, ids };
  };

  it('collects stored files past 1000 rows and note pictures, not chat attachments', async () => {
    const { db, ids } = seeded();
    const keep = await protectedTransferIds(db.asSb(), user);
    expect([...keep].sort()).toEqual([...ids, B].sort());
  });

  it('misses nothing when another device removes a row between two pages', async () => {
    const { db, ids } = seeded();
    const memoIds = Array.from({ length: 1001 }, (_, i) => `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`);
    db.seed('messages', memoIds.map((id, i) => ({ id: `n${String(i).padStart(4, '0')}`, user_id: user, conversation_id: 'notes', attachment_transfer_ids: [id] })));
    const removed = new Set<string>();
    db.afterQuery = (table) => {
      if ((table !== 'storage_files' && table !== 'messages') || removed.has(table)) return;
      removed.add(table);
      const first = table === 'storage_files' ? 'f0000' : 'm1';
      db.tables[table] = db.tables[table]!.filter((r) => r.id !== first);
    };
    const keep = await protectedTransferIds(db.asSb(), user);
    expect([...removed].sort()).toEqual(['messages', 'storage_files']);
    expect([...ids, ...memoIds, B].filter((id) => !keep.has(id))).toEqual([]);
  });

  it('keeps the id a stored file was created with, also after a re-send moved it', async () => {
    const db = new FakeSupabase();
    db.seed('storage_files', [
      { id: 'f1', user_id: user, transfer_id: A, origin_transfer_id: B },
      { id: 'f2', user_id: user, transfer_id: 'old-row', origin_transfer_id: null },
    ]);
    expect([...(await protectedTransferIds(db.asSb(), user))].sort()).toEqual([A, B, 'old-row'].sort());
  });

  it.each(['storage_files', 'conversations', 'messages'])('rejects when reading %s fails', async (table) => {
    const { db } = seeded();
    db.injectError = (t) => (t === table ? { message: 'boom' } : null);
    await expect(protectedTransferIds(db.asSb(), user)).rejects.toThrow('boom');
  });
});

describe('prompt and config wiring', () => {
  it('places the attachments block right before the user text', () => {
    expect(composePrompt({ context: 'C', attachments: 'ATT', user: 'U' })).toBe('C\n\nATT\n\nU');
  });
  it('resolves the attachments dir', () => {
    expect(resolveAttachmentsDir(testConfig({ attachmentsDir: '/z' }))).toBe('/z');
    expect(resolveAttachmentsDir(testConfig())).toMatch(/\.tarry\/attachments$/);
  });
});

describe('ollamaAttachmentText', () => {
  it('inlines small text files, clips big ones, and warns about the rest', async () => {
    const dir = tmp();
    put(dir, A, 'n.txt', 'hello world');
    put(dir, B, 'big.txt', 'y'.repeat(70_000));
    const mk = (id: string, name: string, size: number, kind: LocalAttachment['kind']): LocalAttachment => ({ id, path: join(dir, id, name), name, size, kind });
    const out = await ollamaAttachmentText([mk(A, 'n.txt', 11, 'text'), mk(B, 'big.txt', 70_000, 'text'), mk(A, 'p.png', 5, 'image')]);
    expect(out).toContain('hello world');
    expect(out).toContain('잘림');
    expect(out).not.toContain('y'.repeat(60_001));
    expect(out).toContain('열 수 없습니다: p.png');
    expect(await ollamaAttachmentText([])).toBe('');
  });
});
