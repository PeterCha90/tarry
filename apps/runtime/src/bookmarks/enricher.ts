import type { RealtimeChannel } from '@supabase/supabase-js';
import { errMessage, type Logger } from '../log.js';
import type { OgMetadata } from '../net/og.js';
import type { Sb } from '../supabase.js';

export interface BookmarkEnricherDeps {
  sb: Sb;
  userId: string;
  log: Logger;
  fetchOg: (url: string) => Promise<OgMetadata & { ok: boolean }>;
  /** Safety-net sweep interval (default 10 min). */
  sweepMs?: number;
  /** Only bookmarks newer than this are swept (default 14 days). */
  maxAgeMs?: number;
  limit?: number;
}

interface Row {
  id: string;
  url: string;
  title: string | null;
  description: string | null;
  thumbnail: string | null;
}

const COLS = 'id,url,title,description,thumbnail';

/**
 * Fills a bookmark's missing title/description/thumbnail from the page's OG data. Bookmarks added with
 * the "+" button only store the URL; links dropped into chat are handled by the bookmark intent.
 * Only fields that are still null are written, so user/AI edits always win.
 */
export class BookmarkEnricher {
  private channel: RealtimeChannel | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  /** Ids that yielded nothing this session: never retried in a loop. */
  private readonly tried = new Set<string>();
  private readonly queued = new Set<string>();
  private readonly queue: Row[] = [];
  private draining: Promise<void> = Promise.resolve();
  private running = false;

  constructor(private readonly d: BookmarkEnricherDeps) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.channel = this.d.sb
      // private: public Realtime channels are not allowed (migration 0010)
      .channel(`runtime-bookmarks:${this.d.userId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'bookmarks', filter: `user_id=eq.${this.d.userId}` },
        (payload) => this.enqueue(payload.new as Row),
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') this.d.log.warn('bookmarks channel status', { status });
      });
    await this.sweep();
    this.timer = setInterval(() => void this.sweep(), this.d.sweepMs ?? 10 * 60_000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.channel) await this.d.sb.removeChannel(this.channel).catch(() => undefined);
    this.channel = null;
    await this.draining;
  }

  /** Resolves when everything queued so far has been processed (tests). */
  idle(): Promise<void> {
    return this.draining;
  }

  async sweep(): Promise<void> {
    if (this.stopped) return;
    try {
      const since = new Date(Date.now() - (this.d.maxAgeMs ?? 14 * 86_400_000)).toISOString();
      const { data, error } = await this.d.sb
        .from('bookmarks')
        .select(COLS)
        .eq('user_id', this.d.userId)
        .is('thumbnail', null)
        .or('title.is.null,description.is.null')
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .limit(this.d.limit ?? 25);
      if (error) {
        this.d.log.warn('bookmark sweep failed', error.message);
        return;
      }
      for (const r of (data ?? []) as Row[]) this.enqueue(r);
    } catch (e) {
      this.d.log.warn('bookmark sweep failed', errMessage(e));
    }
    await this.draining;
  }

  private enqueue(row: Row | undefined): void {
    if (this.stopped || !row?.id || !row.url) return;
    if (row.thumbnail || (row.title && row.description)) return;
    if (this.tried.has(row.id) || this.queued.has(row.id)) return;
    this.queued.add(row.id);
    this.queue.push(row);
    if (!this.running) {
      this.running = true;
      this.draining = this.pump();
    }
  }

  private async pump(): Promise<void> {
    try {
      for (let row = this.queue.shift(); row && !this.stopped; row = this.queue.shift()) {
        this.queued.delete(row.id);
        await this.enrich(row).catch((e) => this.d.log.warn('bookmark enrich failed', errMessage(e)));
      }
    } finally {
      this.running = false;
      this.queued.clear();
      this.queue.length = 0;
    }
  }

  private async enrich(row: Row): Promise<void> {
    this.tried.add(row.id);
    const og = await this.d.fetchOg(row.url);
    if (this.stopped) return;
    const title = og.title?.trim() || null;
    const description = og.description?.trim() || null;
    const thumbnail = og.thumbnail?.trim() || null;
    if (!og.ok || (!title && !description && !thumbnail)) {
      this.d.log.debug('bookmark og empty', { id: row.id });
      return;
    }
    // Re-read: the user/AI may have set fields while the fetch ran.
    const { data: cur, error: readErr } = await this.d.sb
      .from('bookmarks')
      .select(COLS)
      .eq('id', row.id)
      .eq('user_id', this.d.userId)
      .maybeSingle();
    if (readErr || !cur) return;
    const c = cur as Row;
    const patch: Partial<Row> = {};
    if (!c.title && title) patch.title = title;
    if (!c.description && description) patch.description = description;
    if (!c.thumbnail && thumbnail) patch.thumbnail = thumbnail;
    if (Object.keys(patch).length === 0) return;
    let q = this.d.sb.from('bookmarks').update(patch).eq('id', row.id).eq('user_id', this.d.userId);
    // Null-guard each written column so a concurrent edit wins.
    for (const k of Object.keys(patch)) q = q.is(k, null);
    const { error } = await q;
    if (error) this.d.log.warn('bookmark enrich update failed', error.message);
    else this.d.log.debug('bookmark enriched', { id: row.id, fields: Object.keys(patch) });
  }
}
