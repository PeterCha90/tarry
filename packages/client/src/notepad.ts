import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import { tr } from './messages.js';
import type { ClientContext } from './types.js';
import { allRows } from './util.js';

/** Same cap as the `notepad_notes.content` check constraint. Counted in characters, like Postgres `char_length`. */
export const NOTEPAD_MAX_CHARS = 200000;

/**
 * A picture in a note is written `![name](tarry-file:<storage file id>)`: the note holds the reference, the bytes
 * are a 저장소 file (copies on devices; the relay keeps an upload for 48 hours).
 */
export const NOTE_IMAGE_PREFIX = 'tarry-file:';
const NOTE_IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const noteImageSrc = (storageFileId: string): string => `${NOTE_IMAGE_PREFIX}${storageFileId}`;

/** The storage file a picture reference names, or null when `src` is not such a reference. */
export function noteImageFileId(src: string): string | null {
  if (!src.startsWith(NOTE_IMAGE_PREFIX)) return null;
  const id = src.slice(NOTE_IMAGE_PREFIX.length);
  return NOTE_IMAGE_ID.test(id) ? id.toLowerCase() : null;
}

/** Every picture reference in a note's Markdown, in order, each once. */
export function noteImageRefs(markdown: string): string[] {
  const out = new Set<string>();
  for (const m of markdown.matchAll(/!\[(?:\\.|[^\]\\])*\]\(<?(tarry-file:[0-9a-fA-F-]{36})>?(?:\s+"(?:\\.|[^"\\])*")?\)/g)) out.add(m[1]!);
  return [...out];
}

/** The part of a picture a note shows, in percent of its width and height. */
export interface NoteImageCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One way a picture is used in a note. The same file may be there whole and cropped. */
export interface NoteImageUse {
  ref: string;
  crop: NoteImageCrop | null;
  /** What `embedNoteImages` looks this use up by: the reference alone when the whole picture shows. */
  key: string;
}

/** A cropped picture in the editor's notation: `![name|crop:x,y,w,h|width](…)`. The file itself is never cut. */
const CROP_IN_NAME = /\|crop:(\d{1,3}(?:\.\d)?),(\d{1,3}(?:\.\d)?),(\d{1,3}(?:\.\d)?),(\d{1,3}(?:\.\d)?)(?=(?:\|\d{2,4})?$)/;

function useOf(name: string, ref: string): NoteImageUse {
  const m = CROP_IN_NAME.exec(name);
  const [x, y, w, h] = m ? m.slice(1).map(Number) : [];
  if (!w || !h || x! + w > 100.1 || y! + h > 100.1) return { ref, crop: null, key: ref };
  return { ref, crop: { x: x!, y: y!, w, h }, key: `${ref}${m![0]}` };
}

/** Every picture of a note with the part of it that shows, in order, each combination once. */
export function noteImageUses(markdown: string): NoteImageUse[] {
  const out = new Map<string, NoteImageUse>();
  for (const m of markdown.matchAll(/!\[((?:\\.|[^\]\\])*)\]\(<?(tarry-file:[0-9a-fA-F-]{36})>?(?:\s+"(?:\\.|[^"\\])*")?\)/g)) {
    const use = useOf(m[1]!, m[2]!);
    out.set(use.key, use);
  }
  return [...out.values()];
}

/**
 * The note as a Markdown file that stands on its own: each picture found in `urls` (`NoteImageUse.key` ->
 * `data:` URL, already cut for a cropped one) is written into the text, so the file shows its pictures wherever it is opened. References
 * without an entry stay as they are; `missing` lists them.
 */
export function embedNoteImages(markdown: string, urls: ReadonlyMap<string, string>): { markdown: string; missing: string[] } {
  const missing = new Set<string>();
  // only where the reference is the target of a picture, never of a plain link
  const out = markdown.replace(/!\[((?:\\.|[^\]\\])*)\]\(<?(tarry-file:[0-9a-fA-F-]{36})>?/g, (whole: string, name: string, ref: string) => {
    const use = useOf(name, ref);
    const url = urls.get(use.key);
    if (url) return `![${use.crop ? name.replace(CROP_IN_NAME, '') : name}](${url}`;
    missing.add(ref);
    return whole;
  });
  return { markdown: out, missing: [...missing] };
}

/** A file name for a note: its title without characters a file system refuses, or `fallback`. Ends in `.md`, or in `ext`. */
export function noteFileName(markdown: string, fallback: string, ext = 'md'): string {
  const title = noteHeadLines(markdown.slice(0, 240)).title;
  const clean = [...title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/[. ]+$/, '');
  return `${clean || fallback}.${ext}`;
}

export interface NotepadNoteHead {
  id: string;
  /** The first 240 characters of the note, for the list preview. */
  head: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotepadNote extends NotepadNoteHead {
  /** Markdown source. */
  content: string;
}

/**
 * 메모장: the user's own notes, each a Markdown text document. Last write wins: `update` replaces the whole content.
 * Changes arrive through `client.realtime.addListener({ onDbChange })` as `table: 'notepad_notes'`.
 */
export interface NotepadApi {
  /** Newest updated first. Does not load full contents. */
  list(): Promise<NotepadNoteHead[]>;
  get(id: string): Promise<NotepadNote | null>;
  create(content?: string): Promise<NotepadNote>;
  /**
   * Replaces the content and returns the stored row. Fails with `TarryError` code `note_not_found` when the note
   * is gone (for example deleted on another device), so the UI can tell it apart from a network failure.
   */
  update(id: string, content: string): Promise<NotepadNote>;
  remove(id: string): Promise<void>;
  /** The storage files any note shows, each once, ids in lowercase. */
  pictureFileIds(): Promise<string[]>;
}

// One Markdown line as plain text: the block marker in front (heading, quote, bullet, number, checkbox) and the
// inline marks are dropped, so a list row reads like the note looks in the editor.
const plainLine = (line: string): string =>
  line
    .replace(/^\s*(?:>\s*)*\\?\[!toggle\\?\][+-]?\s*/i, '') // a foldable title in the editor
    .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]?\]\s+)?|\d+[.)]\s+|\[[ xX]?\]\s+)/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // a picture is not text: a line of pictures alone is no title
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/<\/?u>|<\/?mark(?: class="[a-z-]*")?>/gi, '') // underline and the highlighter are saved as tags
    .replace(/\\([\\`*_{}[\]()#+\-.!>~])/g, '$1')
    .trim();

/**
 * Title and preview for a note in the list, taken from its `head`: the first line with text is the title, the next
 * ones the preview. Rules and code fences are skipped. Both are empty for an empty note.
 */
export function noteHeadLines(head: string): { title: string; preview: string } {
  const lines = head
    .split('\n')
    .filter((l) => !/^(?:\s|&nbsp;|<div style="break-after: page"><\/div>)*$/.test(l)) // empty lines and page breaks
    .filter((l) => !/^\s*(-{3,}|\*{3,}|`{3,}.*)\s*$/.test(l) && !/^\s*\|[\s|:-]*-[\s|:-]*$/.test(l))
    .map((l) => (/^\s*\|.*\|\s*$/.test(l) ? l.trim().slice(1, -1).replace(/(?<!\\)\|/g, ' ').replace(/\s+/g, ' ') : l)) // a table row: its cells
    .map(plainLine)
    .filter((l) => l.length > 0);
  return { title: lines[0] ?? '', preview: lines.slice(1, 3).join(' ') };
}

interface HeadRow {
  id: string;
  head: string | null;
  created_at: string;
  updated_at: string;
}
interface NoteRow extends HeadRow {
  content: string;
}

const toHead = (r: HeadRow): NotepadNoteHead => ({
  id: r.id,
  head: r.head ?? '',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toNote = (r: NoteRow): NotepadNote => ({ ...toHead(r), content: r.content });

// Spreading counts code points like Postgres char_length does, where `.length` counts UTF-16 units and would
// refuse an emoji-heavy note the database accepts. The cheap `.length` test skips the spread for normal notes.
const checkLength = (content: string, ctx: ClientContext): void => {
  if (content.length > NOTEPAD_MAX_CHARS && [...content].length > NOTEPAD_MAX_CHARS) {
    throw new TarryError('validation', tr(ctx.language(), 'noteTooLong'));
  }
};

const HEAD_COLUMNS = 'id, head, created_at, updated_at';

export function createNotepadApi(ctx: ClientContext): NotepadApi {
  const { supabase } = ctx;

  return {
    async list() {
      const res = await supabase.from('notepad_notes').select(HEAD_COLUMNS).order('updated_at', { ascending: false });
      return (unwrap(res) as unknown as HeadRow[]).map(toHead);
    },

    async get(id) {
      const res = await supabase.from('notepad_notes').select('*').eq('id', id).maybeSingle();
      const row = unwrapMaybe(res) as unknown as NoteRow | null;
      return row ? toNote(row) : null;
    },

    async create(content = '') {
      checkLength(content, ctx);
      const userId = await ctx.userId();
      const res = await supabase
        .from('notepad_notes')
        .insert({ id: ctx.newId(), user_id: userId, content })
        .select('*')
        .single();
      return toNote(unwrap(res) as unknown as NoteRow);
    },

    async update(id, content) {
      checkLength(content, ctx);
      const res = await supabase.from('notepad_notes').update({ content }).eq('id', id).select('*').maybeSingle();
      const row = unwrapMaybe(res) as unknown as NoteRow | null;
      // RLS hides other users' rows too, so "no row" covers both a deleted note and one that was never ours
      if (!row) throw new TarryError('note_not_found', tr(ctx.language(), 'e_note_not_found'));
      return toNote(row);
    },

    async remove(id) {
      unwrapVoid(await supabase.from('notepad_notes').delete().eq('id', id));
    },

    async pictureFileIds() {
      const rows = await allRows<{ id: string; content: string }>((from, to) =>
        supabase.from('notepad_notes').select('id, content').like('content', `%${NOTE_IMAGE_PREFIX}%`).order('id').range(from, to),
      );
      const ids = rows.flatMap((r) => noteImageRefs(r.content).map(noteImageFileId));
      return [...new Set(ids.filter((id): id is string => id !== null))];
    },
  };
}
