import { describe, expect, it, vi } from 'vitest';
import { BookmarkEnricher } from '../src/bookmarks/enricher.js';
import { nullLogger } from '../src/log.js';
import type { OgMetadata } from '../src/net/og.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { USER } from './helpers/tool-context.js';

const og = (o: Partial<OgMetadata> & { ok?: boolean } = {}) => ({
  url: 'https://x.test',
  title: 'OG title',
  description: 'OG desc',
  thumbnail: 'https://x.test/i.png',
  siteName: null,
  ok: true,
  ...o,
});
const recent = (minsAgo = 1) => new Date(Date.now() - minsAgo * 60_000).toISOString();
const bm = (id: string, o: Record<string, unknown> = {}) => ({
  id,
  user_id: USER,
  url: `https://${id}.test`,
  title: null,
  description: null,
  thumbnail: null,
  created_at: recent(),
  ...o,
});

function make(db: FakeSupabase, fetchOg: (u: string) => Promise<ReturnType<typeof og>>) {
  return new BookmarkEnricher({ sb: db.asSb(), userId: USER, log: nullLogger, fetchOg });
}

describe('BookmarkEnricher', () => {
  it('sweep fills null fields, oldest first, skipping old or complete rows', async () => {
    const db = new FakeSupabase().seed('bookmarks', [
      bm('b', { created_at: recent(5) }),
      bm('a', { created_at: recent(10) }),
      bm('old', { created_at: new Date(Date.now() - 20 * 86_400_000).toISOString() }),
      bm('done', { title: 't', description: 'd', thumbnail: 'th' }),
      bm('other', { user_id: 'someone-else' }),
    ]);
    const order: string[] = [];
    const e = make(db, async (u) => (order.push(u), og()));
    await e.start();
    await e.stop();
    expect(order).toEqual(['https://a.test', 'https://b.test']);
    expect(db.tables.bookmarks!.find((r) => r.id === 'a')).toMatchObject({ title: 'OG title', description: 'OG desc', thumbnail: 'https://x.test/i.png' });
    expect(db.tables.bookmarks!.find((r) => r.id === 'old')!.title).toBeNull();
    expect(db.tables.bookmarks!.find((r) => r.id === 'other')!.title).toBeNull();
  });

  it('never overwrites an existing title or description', async () => {
    const db = new FakeSupabase().seed('bookmarks', [bm('a', { title: 'mine' })]);
    const e = make(db, async () => og());
    await e.start();
    await e.stop();
    expect(db.tables.bookmarks![0]).toMatchObject({ title: 'mine', description: 'OG desc', thumbnail: 'https://x.test/i.png' });
  });

  it('keeps edits made while the fetch was in flight', async () => {
    const db = new FakeSupabase().seed('bookmarks', [bm('a')]);
    const e = make(db, async () => {
      db.tables.bookmarks![0]!.description = 'edited meanwhile';
      return og();
    });
    await e.start();
    await e.stop();
    expect(db.tables.bookmarks![0]).toMatchObject({ title: 'OG title', description: 'edited meanwhile' });
  });

  it('does not retry failed or empty fetches within a session', async () => {
    const db = new FakeSupabase().seed('bookmarks', [bm('a'), bm('b')]);
    const fetchOg = vi.fn(async (u: string) => (u.includes('a.') ? og({ ok: false }) : og({ title: null, description: null, thumbnail: null })));
    const e = make(db, fetchOg);
    await e.start();
    await e.sweep();
    await e.sweep();
    await e.stop();
    expect(fetchOg).toHaveBeenCalledTimes(2);
    expect(db.tables.bookmarks!.every((r) => r.title === null)).toBe(true);
  });

  it('enriches a bookmark inserted after start (realtime INSERT)', async () => {
    const db = new FakeSupabase();
    const fetchOg = vi.fn(async () => og());
    const e = make(db, fetchOg);
    await e.start();
    const row = bm('new');
    db.seed('bookmarks', [row]);
    db.emitInsert('bookmarks', row);
    await e.idle();
    expect(fetchOg).toHaveBeenCalledWith('https://new.test');
    expect(db.tables.bookmarks![0]).toMatchObject({ title: 'OG title', thumbnail: 'https://x.test/i.png' });
    await e.stop();
  });

  it('does nothing after stop and never throws', async () => {
    const db = new FakeSupabase().seed('bookmarks', [bm('a')]);
    const e = make(db, async () => {
      throw new Error('boom');
    });
    await expect(e.start()).resolves.toBeUndefined();
    await e.stop();
    const fetchOg = vi.fn(async () => og());
    const e2 = make(db, fetchOg);
    await e2.sweep();
    expect(fetchOg).not.toHaveBeenCalled();
  });
});
