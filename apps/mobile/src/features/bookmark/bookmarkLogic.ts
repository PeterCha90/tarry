import type { Bookmark } from '@tarry/shared';

export const ALL_TAB = 'all';
export const UNSORTED_TAB = 'unsorted';

/** BM-5/BM-6: filter by category tab (incl. 미분류), unread only, and free-text search. */
export function visibleBookmarks(bookmarks: Bookmark[], opts: { tab: string; unreadOnly: boolean; query: string }): Bookmark[] {
  const q = opts.query.trim().toLowerCase();
  return bookmarks
    .filter((b) => {
      if (opts.tab === UNSORTED_TAB) return b.category_id === null;
      if (opts.tab !== ALL_TAB) return b.category_id === opts.tab;
      return true;
    })
    .filter((b) => (opts.unreadOnly ? !b.is_read : true))
    .filter((b) => (q ? `${b.title ?? ''} ${b.description ?? ''} ${b.url}`.toLowerCase().includes(q) : true))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
