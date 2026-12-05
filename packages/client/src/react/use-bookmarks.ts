import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Bookmark } from '@tarry/shared';
import type { TarryClient } from '../client.js';
import { selectBookmarks, type BookmarkQuery } from '../bookmarks.js';
import { qk } from './keys.js';
import { useTarryClient } from './provider.js';

/** Optimistic read/unread flip (BM-6), also used by the `bookmark.markRead` local action. */
export async function setBookmarkReadOptimistic(
  qc: QueryClient,
  client: TarryClient,
  id: string,
  isRead: boolean,
): Promise<Bookmark> {
  await qc.cancelQueries({ queryKey: qk.bookmarks });
  const prevList = qc.getQueryData<Bookmark[]>(qk.bookmarkList);
  const prevItem = qc.getQueryData<Bookmark | null>(qk.bookmark(id));
  const patch = (b: Bookmark): Bookmark => (b.id === id ? { ...b, is_read: isRead } : b);
  if (prevList) qc.setQueryData<Bookmark[]>(qk.bookmarkList, prevList.map(patch));
  if (prevItem) qc.setQueryData<Bookmark | null>(qk.bookmark(id), patch(prevItem));
  try {
    const saved = await client.bookmarks.setRead(id, isRead);
    qc.setQueryData<Bookmark | null>(qk.bookmark(id), saved);
    return saved;
  } catch (e) {
    if (prevList) qc.setQueryData(qk.bookmarkList, prevList);
    if (prevItem !== undefined) qc.setQueryData(qk.bookmark(id), prevItem);
    throw e;
  } finally {
    void qc.invalidateQueries({ queryKey: qk.bookmarks });
  }
}

export function useBookmarkCategories() {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.bookmarkCategories, queryFn: () => client.bookmarks.listCategories() });
}

/** All bookmarks (one cache) with a category / unread / search view on top (BM-5). */
export function useBookmarks(query: BookmarkQuery = {}) {
  const client = useTarryClient();
  const q = useQuery({ queryKey: qk.bookmarkList, queryFn: () => client.bookmarks.list() });
  const { category, unreadOnly, search, limit } = query;
  const bookmarks = useMemo(
    () => selectBookmarks(q.data ?? [], { category, unreadOnly, search, limit }),
    [q.data, category, unreadOnly, search, limit],
  );
  return { ...q, all: q.data ?? [], bookmarks };
}

export function useBookmark(id: string | null | undefined) {
  const client = useTarryClient();
  return useQuery({
    queryKey: qk.bookmark(id ?? ''),
    queryFn: () => client.bookmarks.get(id as string),
    enabled: !!id,
  });
}

export function useBookmarkMutations() {
  const client = useTarryClient();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: qk.bookmarks });
  return {
    create: useMutation({
      mutationFn: (v: { url: string; title?: string | null; categoryId?: string | null }) => client.bookmarks.create(v),
      onSuccess: done,
    }),
    move: useMutation({
      mutationFn: (v: { id: string; categoryId: string | null }) => client.bookmarks.move(v.id, v.categoryId),
      onSuccess: done,
    }),
    setRead: useMutation({
      mutationFn: (v: { id: string; isRead: boolean }) => setBookmarkReadOptimistic(qc, client, v.id, v.isRead),
    }),
    remove: useMutation({ mutationFn: (id: string) => client.bookmarks.delete(id), onSuccess: done }),
    createCategory: useMutation({ mutationFn: (name: string) => client.bookmarks.createCategory(name), onSuccess: done }),
    renameCategory: useMutation({
      mutationFn: (v: { id: string; name: string }) => client.bookmarks.renameCategory(v.id, v.name),
      onSuccess: done,
    }),
    deleteCategory: useMutation({ mutationFn: (id: string) => client.bookmarks.deleteCategory(id), onSuccess: done }),
    mergeCategories: useMutation({
      mutationFn: (v: { fromId: string; intoId: string }) => client.bookmarks.mergeCategories(v.fromId, v.intoId),
      onSuccess: done,
    }),
  };
}
