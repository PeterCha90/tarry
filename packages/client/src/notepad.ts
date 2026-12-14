import { TarryError, unwrap, unwrapMaybe, unwrapVoid } from './errors.js';
import { tr } from './messages.js';
import type { ClientContext } from './types.js';

/** Same cap as the `notepad_notes.content` check constraint. Counted in characters, like Postgres `char_length`. */
export const NOTEPAD_MAX_CHARS = 200000;

/**
 * A picture in a note is written `![name](tarry-file:<storage file id>)`: the note holds the reference, the bytes
 * are a 저장소 file (48 hours on the relay, a copy on the device that added it and on the Core PC).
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

/**
 * The note as a Markdown file that stands on its own: each picture reference found in `urls` (reference ->
 * `data:` URL) is written into the text, so the file shows its pictures wherever it is opened. References
 * without an entry stay as they are; `missing` lists them.
 */
export function embedNoteImages(markdown: string, urls: ReadonlyMap<string, string>): { markdown: string; missing: string[] } {
  const missing = new Set<string>();
  // only where the reference is the target of a picture, never of a plain link
  const out = markdown.replace(/(!\[(?:\\.|[^\]\\])*\]\()<?(tarry-file:[0-9a-fA-F-]{36})>?/g, (whole: string, head: string, ref: string) => {
    const url = urls.get(ref);
    if (url) return `${head}${url}`;
    missing.add(ref);
    return whole;
  });
  return { markdown: out, missing: [...missing] };
}

/** A file name for a note: its title without characters a file system refuses, or `fallback`. Always ends in `.md`. */
export function noteFileName(markdown: string, fallback: string): string {
  const title = noteHeadLines(markdown.slice(0, 240)).title;
  const clean = [...title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/[. ]+$/, '');
  return `${clean || fallback}.md`;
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
}

// One Markdown line as plain text: the block marker in front (heading, quote, bullet, number, checkbox) and the
// inline marks are dropped, so a list row reads like the note looks in the editor.
const plainLine = (line: string): string =>
  line
    .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]?\]\s+)?|\d+[.)]\s+|\[[ xX]?\]\s+)/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // a picture is not text: a line of pictures alone is no title
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/<\/?u>/gi, '') // underline is saved as <u>text</u>
    .replace(/\\([\\`*_{}[\]()#+\-.!>~])/g, '$1')
    .trim();

/**
 * Title and preview for a note in the list, taken from its `head`: the first line with text is the title, the next
 * ones the preview. Rules and code fences are skipped. Both are empty for an empty note.
 */
export function noteHeadLines(head: string): { title: string; preview: string } {
  const lines = head
    .split('\n')
    .filter((l) => !/^\s*(-{3,}|\*{3,}|`{3,}.*)\s*$/.test(l))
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
  };
}
