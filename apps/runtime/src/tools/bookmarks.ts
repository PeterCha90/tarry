import type { OgMetadata } from '../net/og.js';
import type { Sb } from '../supabase.js';
import { parseWebLink, type Language } from '@tarry/shared';
import { rt } from '../i18n.js';

/** Korean name of the fallback category; English accounts use `uncategorizedName('en')` ('Uncategorized'). */
export const UNCATEGORIZED = '미분류';
export const uncategorizedName = (lang?: Language): string => rt(lang, 'uncategorized');
const CATEGORY_MAX = 40;

/** Normalise a model/user supplied category ("개발 > React"): trim, collapse spaces, cap at 40 chars. */
export function normalizeCategory(raw: string | null | undefined, lang?: Language): string {
  const t = (raw ?? '').replace(/\s*[>/›»]\s*/g, ' > ').replace(/\s+/g, ' ').trim();
  if (!t) return uncategorizedName(lang);
  return t.length > CATEGORY_MAX ? t.slice(0, CATEGORY_MAX).trim() : t;
}

export async function ensureBookmarkCategory(sb: Sb, userId: string, name: string): Promise<string> {
  const find = async () => {
    const { data, error } = await sb.from('bookmark_categories').select('id').eq('user_id', userId).eq('name', name).maybeSingle();
    if (error) throw new Error(`bookmark_categories: ${error.message}`);
    return data?.id ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const { data, error } = await sb.from('bookmark_categories').insert({ user_id: userId, name }).select('id').single();
  if (error) {
    if (error.code === '23505') {
      const again = await find();
      if (again) return again;
    }
    throw new Error(`bookmark_categories: ${error.message}`);
  }
  return data.id;
}

export async function listBookmarkCategories(sb: Sb, userId: string): Promise<string[]> {
  const { data, error } = await sb.from('bookmark_categories').select('name').eq('user_id', userId).order('name');
  if (error) throw new Error(`bookmark_categories: ${error.message}`);
  return (data ?? []).map((r) => r.name);
}

export interface SavedBookmark {
  id: string;
  url: string;
  title: string | null;
  category: string;
  duplicate: boolean;
}

/** Insert a bookmark (deduplicated per user+url). */
export async function saveBookmark(
  sb: Sb,
  userId: string,
  input: { url: string; meta?: Partial<OgMetadata>; title?: string | null; description?: string | null; category?: string | null; lang?: Language },
): Promise<SavedBookmark> {
  if (!parseWebLink(input.url)) throw new Error(`not a valid web link: ${input.url}`);
  const category = normalizeCategory(input.category, input.lang);
  const { data: dup, error: dupErr } = await sb
    .from('bookmarks')
    .select('id,title,category_id')
    .eq('user_id', userId)
    .eq('url', input.url)
    .limit(1)
    .maybeSingle();
  if (dupErr) throw new Error(`bookmarks: ${dupErr.message}`);
  if (dup) return { id: dup.id, url: input.url, title: dup.title, category, duplicate: true };

  const categoryId = await ensureBookmarkCategory(sb, userId, category);
  const title = input.title ?? input.meta?.title ?? new URL(input.url).hostname;
  const { data, error } = await sb
    .from('bookmarks')
    .insert({
      user_id: userId,
      category_id: categoryId,
      url: input.url,
      title,
      description: input.description ?? input.meta?.description ?? null,
      thumbnail: input.meta?.thumbnail ?? null,
    })
    .select('id')
    .single();
  if (error) throw new Error(`bookmarks: ${error.message}`);
  return { id: data.id, url: input.url, title, category, duplicate: false };
}
