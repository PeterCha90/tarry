import { parseWebLink, type Bookmark, type BookmarkCategory } from '@tarry/shared';
import { TarryError, toTarryError, unwrap, unwrapVoid } from './errors.js';
import type { ClientContext } from './types.js';
import { invokeFn } from './functions.js';
import { escapeLike, quoteFilterValue } from './util.js';
import type { Language } from '@tarry/shared';
import { tr } from './messages.js';

export interface BookmarkQuery {
  /** `undefined`/'all' = every bookmark; `'uncategorized'` = BM-7 "미분류". */
  category?: 'all' | 'uncategorized' | string;
  unreadOnly?: boolean;
  /** BM-5: free text over title, description and url. */
  search?: string;
  limit?: number;
}

/** Same filter on the client (cache) side, so search/category views react to optimistic edits. */
export function selectBookmarks(items: readonly Bookmark[], q: BookmarkQuery = {}): Bookmark[] {
  const needle = q.search?.trim().toLowerCase();
  const out = items.filter((b) => {
    if (q.unreadOnly && b.is_read) return false;
    if (q.category && q.category !== 'all') {
      if (q.category === 'uncategorized' ? b.category_id !== null : b.category_id !== q.category) return false;
    }
    if (needle) {
      const hay = `${b.title ?? ''}\n${b.description ?? ''}\n${b.url}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
  out.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return q.limit ? out.slice(0, q.limit) : out;
}

export interface BookmarkPreview {
  url: string;
  title: string | null;
  description: string | null;
  thumbnail: string | null;
  /** Why the texts are empty: the page was slow or unreachable. */
  reason: 'timeout' | 'fetch_failed' | null;
}

const PREVIEW_COLUMNS = ['title', 'description', 'thumbnail'] as const;

export interface BookmarksApi {
  /** Page texts from the edge function `bookmark-preview`. Errors: `invalid_url`, `blocked_url`, `rate_limited`. */
  preview(url: string): Promise<BookmarkPreview>;
  /**
   * Writes only the columns that are still null. null = nothing was written. A failed preview is null; a failed write
   * rejects (earlier columns stay), so run it after the bookmark is saved and catch.
   */
  fillPreview(bookmark: Bookmark): Promise<Bookmark | null>;
  listCategories(): Promise<BookmarkCategory[]>;
  createCategory(name: string): Promise<BookmarkCategory>;
  renameCategory(id: string, name: string): Promise<BookmarkCategory>;
  /** Bookmarks of a deleted category become "미분류" (FK on delete set null). */
  deleteCategory(id: string): Promise<void>;
  /** BM-4: merge `fromId` into `intoId` (moves all bookmarks, then deletes the source category). Returns moved count. */
  mergeCategories(fromId: string, intoId: string): Promise<number>;
  /** Server-side filtered list (search uses ilike on title / description / url). */
  list(q?: BookmarkQuery): Promise<Bookmark[]>;
  get(id: string): Promise<Bookmark | null>;
  /** Manual save (the agent normally saves from chat, BM-1). */
  create(input: { url: string; title?: string | null; categoryId?: string | null }): Promise<Bookmark>;
  /** BM-4: move to a category (null = 미분류). */
  move(id: string, categoryId: string | null): Promise<Bookmark>;
  /** BM-6 */
  setRead(id: string, isRead: boolean): Promise<Bookmark>;
  delete(id: string): Promise<void>;
}

const cleanName = (name: string, lang: Language): string => {
  const n = name.trim();
  if (n.length < 1 || n.length > 40) throw new TarryError('validation', tr(lang, 'categoryNameLength'));
  return n;
};

export function createBookmarksApi(ctx: ClientContext): BookmarksApi {
  const { supabase } = ctx;

  const list: BookmarksApi['list'] = async (q = {}) => {
    let query = supabase.from('bookmarks').select('*');
    if (q.category === 'uncategorized') query = query.is('category_id', null);
    else if (q.category && q.category !== 'all') query = query.eq('category_id', q.category);
    if (q.unreadOnly) query = query.eq('is_read', false);
    const needle = q.search?.trim();
    if (needle) {
      const pattern = quoteFilterValue(`%${escapeLike(needle)}%`);
      query = query.or(`title.ilike.${pattern},description.ilike.${pattern},url.ilike.${pattern}`);
    }
    query = query.order('created_at', { ascending: false });
    if (q.limit) query = query.limit(q.limit);
    return unwrap(await query) as unknown as Bookmark[];
  };

  const preview: BookmarksApi['preview'] = (url) => invokeFn<BookmarkPreview>(supabase, 'bookmark-preview', { url });

  return {
    preview,

    async fillPreview(bookmark) {
      const empty = PREVIEW_COLUMNS.filter((c) => bookmark[c] === null);
      if (empty.length === 0) return null;
      // background work: a missing preview is not an error for the user
      const page = await preview(bookmark.url).catch(() => null);
      let written: Bookmark | null = null;
      for (const column of empty) {
        const value = page?.[column];
        if (!value) continue;
        const patch: Partial<Record<(typeof PREVIEW_COLUMNS)[number], string>> = { [column]: value };
        // one column per write: something filled meanwhile (Core PC, the user) stays and does not block the others
        const res = await supabase.from('bookmarks').update(patch).eq('id', bookmark.id).is(column, null).select('*').maybeSingle();
        if (res.error) throw toTarryError(res.error);
        if (res.data) written = res.data as unknown as Bookmark;
      }
      return written;
    },

    async listCategories() {
      const res = await supabase.from('bookmark_categories').select('*').order('name', { ascending: true });
      return unwrap(res) as unknown as BookmarkCategory[];
    },

    async createCategory(name) {
      const userId = await ctx.userId();
      const res = await supabase
        .from('bookmark_categories')
        .insert({ id: ctx.newId(), user_id: userId, name: cleanName(name, ctx.language()) })
        .select('*')
        .single();
      return unwrap(res) as unknown as BookmarkCategory;
    },

    async renameCategory(id, name) {
      const res = await supabase
        .from('bookmark_categories')
        .update({ name: cleanName(name, ctx.language()) })
        .eq('id', id)
        .select('*')
        .single();
      return unwrap(res) as unknown as BookmarkCategory;
    },

    async deleteCategory(id) {
      unwrapVoid(await supabase.from('bookmark_categories').delete().eq('id', id));
    },

    async mergeCategories(fromId, intoId) {
      if (fromId === intoId) throw new TarryError('validation', tr(ctx.language(), 'sameCategory'));
      const moved = unwrap(
        await supabase.from('bookmarks').update({ category_id: intoId }).eq('category_id', fromId).select('id'),
      );
      unwrapVoid(await supabase.from('bookmark_categories').delete().eq('id', fromId));
      return moved.length;
    },

    list,

    async get(id) {
      const res = await supabase.from('bookmarks').select('*').eq('id', id).maybeSingle();
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      return (res.data as unknown as Bookmark | null) ?? null;
    },

    async create({ url, title, categoryId }) {
      const link = parseWebLink(url);
      if (!link) {
        const otherScheme = /^(?!https?:)[a-z][a-z0-9+.-]*:\/\//i.test(url.trim());
        throw new TarryError('validation', tr(ctx.language(), otherScheme ? 'httpLinkOnly' : 'invalidLink'));
      }
      const userId = await ctx.userId();
      const res = await supabase
        .from('bookmarks')
        .insert({
          id: ctx.newId(),
          user_id: userId,
          url: link,
          title: title ?? null,
          category_id: categoryId ?? null,
        })
        .select('*')
        .single();
      return unwrap(res) as unknown as Bookmark;
    },

    async move(id, categoryId) {
      const res = await supabase.from('bookmarks').update({ category_id: categoryId }).eq('id', id).select('*').single();
      return unwrap(res) as unknown as Bookmark;
    },

    async setRead(id, isRead) {
      const res = await supabase.from('bookmarks').update({ is_read: isRead }).eq('id', id).select('*').single();
      return unwrap(res) as unknown as Bookmark;
    },

    async delete(id) {
      unwrapVoid(await supabase.from('bookmarks').delete().eq('id', id));
    },
  };
}
