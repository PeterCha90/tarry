// Tools over the user's 보관소 (메모장, 저장소, 예전에 남긴 메모) and the wiki built from it. Everything is filtered by user_id.
// The writes are save_note (a new 메모장 note) and update_note (a change to one the user names). Nothing is ever deleted.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { rt } from '../i18n.js';
import { attachmentKind } from '../attachments.js';
import { attachmentNames, findLocalCopy, isTextLike, readTextHead } from '../wiki/sources.js';
import { embedNoteImages, NoteImageError, noteImageIds } from './noteImages.js';
import { defineTool, fail, ok, type ToolContext } from './types.js';

/** Most of one item returned to the model (a journal entry can be 200k characters). */
export const ARCHIVE_TEXT_CHARS = 20_000;
const SNIPPET_CHARS = 200;
/** The notepad_notes row cap (the table's check constraint). */
export const NOTE_MAX_CHARS = 200_000;
const MAX_TOKENS = 5;

const kindArg = z.enum(['memo', 'journal', 'file']);
type ArchiveKind = z.infer<typeof kindArg>;

const json = (v: unknown) => JSON.stringify(v);
const en = (ctx: ToolContext) => ctx.lang === 'en';

function cap(text: string): { text: string; truncated: boolean; total_chars: number } {
  return text.length > ARCHIVE_TEXT_CHARS
    ? { text: text.slice(0, ARCHIVE_TEXT_CHARS), truncated: true, total_chars: text.length }
    : { text, truncated: false, total_chars: text.length };
}

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** The start of the text, or the stretch around the first matching word. */
function snippet(text: string, tokens: string[]): string {
  const lower = text.toLowerCase();
  const at = tokens.map((t) => lower.indexOf(t.toLowerCase())).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const from = Math.max(0, at - 40);
  return `${from > 0 ? '…' : ''}${oneLine(text.slice(from, from + SNIPPET_CHARS + 40), SNIPPET_CHARS)}`;
}

const firstLine = (text: string): string => oneLine(text.split('\n').find((l) => l.trim()) ?? '', 60);

/** `%`, `_` and `\` are LIKE wildcards: a word is searched as the text it is. */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function queryTokens(q: string | undefined): string[] {
  return [...new Set((q ?? '').split(/\s+/).map((t) => t.trim()).filter(Boolean))].slice(0, MAX_TOKENS);
}

async function notesConversationId(ctx: ToolContext): Promise<string | null> {
  const { data } = await ctx.sb.from('conversations').select('id').eq('user_id', ctx.userId).eq('kind', 'notes').maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

interface Item {
  id: string;
  kind: ArchiveKind;
  title: string;
  snippet: string;
  date: string;
}

type Q = {
  ilike(col: string, pattern: string): Q;
  [k: string]: any;
};

/** AND of all words; with no match for the whole question, the longest word alone (Korean words carry particles). */
async function withWords<T>(run: (words: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, words: string[]): Promise<T[]> {
  const first = await run(words);
  if (first.error) throw new Error(first.error.message);
  if ((first.data ?? []).length > 0 || words.length < 2) return first.data ?? [];
  const longest = [...words].sort((a, b) => b.length - a.length)[0]!;
  const second = await run([longest]);
  if (second.error) throw new Error(second.error.message);
  return second.data ?? [];
}

async function searchMemos(ctx: ToolContext, words: string[], limit: number): Promise<Item[]> {
  const convId = await notesConversationId(ctx);
  if (!convId) return [];
  const rows = await withWords<Record<string, any>>((w) => {
    let q: Q = ctx.sb.from('messages').select('id,content,created_at,attachment_transfer_ids').eq('user_id', ctx.userId).eq('conversation_id', convId).eq('role', 'user') as never;
    for (const t of w) q = q.ilike('content', `%${likeEscape(t)}%`);
    return q.order('created_at', { ascending: false }).limit(limit) as never;
  }, words);
  return rows.map((r) => ({ id: r.id, kind: 'memo', title: firstLine(r.content ?? '') || (en(ctx) ? '(files only)' : '(파일만)'), snippet: snippet(r.content ?? '', words), date: String(r.created_at ?? '') }));
}

async function searchJournal(ctx: ToolContext, words: string[], limit: number): Promise<Item[]> {
  const rows = await withWords<Record<string, any>>((w) => {
    let q: Q = ctx.sb.from('notepad_notes').select('id,content,updated_at').eq('user_id', ctx.userId) as never;
    for (const t of w) q = q.ilike('content', `%${likeEscape(t)}%`);
    return q.order('updated_at', { ascending: false }).limit(limit) as never;
  }, words);
  return rows.map((r) => ({ id: r.id, kind: 'journal', title: firstLine(r.content ?? ''), snippet: snippet(r.content ?? '', words), date: String(r.updated_at ?? '') }));
}

async function searchFiles(ctx: ToolContext, words: string[], limit: number): Promise<Item[]> {
  const rows = await withWords<Record<string, any>>((w) => {
    let q: Q = ctx.sb.from('storage_files').select('id,file_name,mime_type,size,folder_id,updated_at').eq('user_id', ctx.userId) as never;
    for (const t of w) q = q.ilike('file_name', `%${likeEscape(t)}%`);
    return q.order('updated_at', { ascending: false }).limit(limit) as never;
  }, words);
  const folderIds = [...new Set(rows.map((r) => r.folder_id).filter((x): x is string => typeof x === 'string'))];
  const names = new Map<string, string>();
  if (folderIds.length) {
    const { data } = await ctx.sb.from('storage_folders').select('id,name').eq('user_id', ctx.userId).in('id', folderIds);
    for (const f of data ?? []) names.set(f.id, f.name);
  }
  return rows.map((r) => ({
    id: r.id,
    kind: 'file',
    title: String(r.file_name),
    snippet: [names.get(r.folder_id) ? `${names.get(r.folder_id)}/` : '', r.mime_type ?? attachmentKind(String(r.file_name)), `${r.size ?? 0} bytes`].filter(Boolean).join(' · '),
    date: String(r.updated_at ?? ''),
  }));
}

const searchArchive = defineTool({
  name: 'search_archive',
  description:
    '사용자의 보관소(메모장, 저장소의 파일, 예전에 남긴 메모)에서 찾는다. query가 없으면 최근 항목을 새것부터 돌려준다. 각 항목은 id, kind(memo/journal/file), title, snippet, date. 전체 내용은 read_archive_item으로 읽는다.',
  schema: z.object({
    query: z.string().trim().min(1).max(200).optional().describe('찾을 말 (공백으로 나눈 단어가 모두 들어간 항목, 파일은 이름)'),
    kind: kindArg.optional().describe('memo=예전에 남긴 메모, journal=메모장, file=저장소 파일. 없으면 전부'),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  async handler(ctx, a) {
    const words = queryTokens(a.query);
    const kinds: ArchiveKind[] = a.kind ? [a.kind] : ['memo', 'journal', 'file'];
    const lists = await Promise.all(
      kinds.map((k) => (k === 'memo' ? searchMemos(ctx, words, a.limit) : k === 'journal' ? searchJournal(ctx, words, a.limit) : searchFiles(ctx, words, a.limit))),
    );
    const items = lists.flat().sort((x, y) => y.date.localeCompare(x.date)).slice(0, a.limit);
    return ok(json({ items, count: items.length }));
  },
});

const readArchiveItem = defineTool({
  name: 'read_archive_item',
  description: '보관소 항목 하나를 통째로 읽는다 (search_archive가 준 kind와 id). 메모장과 예전 메모는 전체 글, 파일은 정보와 (읽을 수 있으면) 텍스트. 아주 긴 글은 앞부분만 오고 truncated가 true다.',
  schema: z.object({ kind: kindArg, id: z.string().trim().min(1).max(64) }),
  async handler(ctx, a) {
    const notFound = fail(en(ctx) ? 'No such item in the archive.' : '보관소에 그런 항목이 없어요.');
    if (a.kind === 'memo') {
      const convId = await notesConversationId(ctx);
      if (!convId) return notFound;
      const { data } = await ctx.sb
        .from('messages')
        .select('id,content,created_at,edited_at,attachment_transfer_ids')
        .eq('id', a.id)
        .eq('user_id', ctx.userId)
        .eq('conversation_id', convId)
        .maybeSingle();
      if (!data) return notFound;
      const attachments = ctx.attachmentsDir ? await attachmentNames({ sb: ctx.sb, userId: ctx.userId, attachmentsDir: ctx.attachmentsDir }, data.attachment_transfer_ids ?? []) : [];
      return ok(json({ id: data.id, kind: 'memo', date: data.created_at, ...(data.edited_at ? { edited_at: data.edited_at } : {}), ...cap(String(data.content ?? '')), attachments }));
    }
    if (a.kind === 'journal') {
      const { data } = await ctx.sb.from('notepad_notes').select('id,content,created_at,updated_at').eq('id', a.id).eq('user_id', ctx.userId).maybeSingle();
      if (!data) return notFound;
      return ok(json({ id: data.id, kind: 'journal', created_at: data.created_at, date: data.updated_at, ...cap(String(data.content ?? '')) }));
    }
    const { data } = await ctx.sb.from('storage_files').select('id,folder_id,transfer_id,file_name,mime_type,size,created_at,updated_at').eq('id', a.id).eq('user_id', ctx.userId).maybeSingle();
    if (!data) return notFound;
    let folder: string | null = null;
    if (data.folder_id) {
      const f = await ctx.sb.from('storage_folders').select('name').eq('id', data.folder_id).eq('user_id', ctx.userId).maybeSingle();
      folder = (f.data?.name as string | undefined) ?? null;
    }
    const base = { id: data.id, kind: 'file', name: data.file_name, mime_type: data.mime_type, size: data.size, folder, date: data.updated_at };
    let content: string | null = null;
    if (ctx.attachmentsDir && isTextLike(String(data.file_name), data.mime_type)) {
      const local = await findLocalCopy({ attachmentsDir: ctx.attachmentsDir, ...(ctx.downloadsDir ? { downloadsDir: ctx.downloadsDir } : {}) }, data.transfer_id, String(data.file_name));
      if (local) content = await readTextHead(local.path);
    }
    return ok(json(content === null ? { ...base, text_available: false } : { ...base, text_available: true, ...cap(content) }));
  },
});

const wikiOff = (ctx: ToolContext) => fail(en(ctx) ? 'The wiki is turned off (memory is off on this PC).' : '위키를 쓸 수 없어요 (이 PC의 기억 기능이 꺼져 있어요).');

const searchWiki = defineTool({
  name: 'search_wiki',
  description: '사용자의 지식 위키(보관소의 메모장, 예전 메모, 파일과 지난 대화를 정리한 사람, 장소, 프로젝트, 개념 페이지와 원본 요약)에서 찾는다. 각 결과는 id, title, kind, summary. 자세히는 read_wiki_page.',
  schema: z.object({ query: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(50).default(10) }),
  async handler(ctx, a) {
    if (!ctx.wiki?.enabled) return wikiOff(ctx);
    const nodes = await ctx.wiki.search(a.query, a.limit);
    return ok(json({ nodes, count: nodes.length }));
  },
});

const readWikiPage = defineTool({
  name: 'read_wiki_page',
  description: '위키 페이지 하나를 읽는다 (search_wiki가 준 id, 예: topics/이마트). 본문과 연결된 페이지(links)와 이 페이지를 가리키는 페이지(backlinks)를 돌려준다.',
  schema: z.object({ id: z.string().trim().min(1).max(300) }),
  async handler(ctx, a) {
    if (!ctx.wiki?.enabled) return wikiOff(ctx);
    const page = await ctx.wiki.page(a.id, { full: true });
    if (!page) return fail(en(ctx) ? 'No such wiki page.' : '그런 위키 페이지가 없어요.');
    const c = cap(page.body);
    return ok(json({ ...page, body: c.text, truncated: c.truncated }));
  },
});


const saveNote = defineTool({
  name: 'save_note',
  description:
    '보관소 메모장에 새 노트를 만든다 (마크다운 문서, 메모장에서 .md 파일로 내보낼 수 있다). 대화 내용 정리, 회의록, 요약을 메모장에 남겨 달라고 할 때 쓴다. 첫 줄은 "# 제목"으로 쓴다 (목록에 제목으로 보인다). 이미 있는 노트를 고치거나 내용을 덧붙일 때는 이 도구가 아니라 update_note를 쓴다. 그림도 넣을 수 있다: 그림마다 따로 한 줄에 ![설명](경로)로 쓰고, 경로는 작업 폴더 안의 그림 파일(상대 경로)이나 사용자가 보낸 첨부 그림의 경로다 (png, jpg, gif, webp, svg, 한 장 10MB까지). 그 그림은 저장소의 "메모장 사진" 폴더에 들어가고 노트에 보인다. 접었다 펴는 토글은 "> [!toggle]- 제목" 한 줄 아래에 내용을 줄마다 "> "로 시작해 쓴다 (- 는 접힌 채, + 는 펼친 채). 형광펜은 <mark>글</mark>(노랑)이나 <mark class="green">글</mark>로 쓴다 (색: orange, pink, purple, blue, green). 웹 주소(http)의 그림은 노트에 보이지 않으니, 먼저 작업 폴더에 내려받아 그 파일 경로를 쓴다.',
  schema: z.object({
    content: z.string().trim().min(1).max(NOTE_MAX_CHARS).describe('노트 전체 내용 (마크다운, 첫 줄은 # 제목, 그림은 ![설명](작업 폴더 안 경로))'),
  }),
  async handler(ctx, a) {
    // pictures named by a path on this PC go into 저장소 first; the note then points at them
    let content = a.content;
    let pictures = { stored: 0, web: [] as string[] };
    try {
      const r = await embedNoteImages(ctx, a.content);
      content = r.content;
      pictures = { stored: r.stored, web: r.web };
    } catch (e) {
      if (e instanceof NoteImageError) return fail(e.message);
      throw e;
    }
    const undo = async () => {
      const ids = pictures.stored ? noteImageIds(content).filter((id) => !a.content.includes(id)) : [];
      if (ids.length) await ctx.sb.from('storage_files').delete().eq('user_id', ctx.userId).in('id', ids);
    };
    if (content.length > NOTE_MAX_CHARS) {
      await undo();
      return fail(rt(ctx.lang, 'noteSaveFailed', { error: `${content.length} > ${NOTE_MAX_CHARS}` }));
    }
    const { data, error } = await ctx.sb
      .from('notepad_notes')
      .insert({ id: randomUUID(), user_id: ctx.userId, content })
      .select('id,created_at')
      .single();
    if (error) {
      await undo();
      return fail(rt(ctx.lang, 'noteSaveFailed', { error: error.message }));
    }
    return ok(
      json({
        id: data.id,
        kind: 'journal',
        title: firstLine(content).replace(/^#+\s*/, ''),
        chars: content.length,
        created_at: data.created_at,
        ...(pictures.stored ? { pictures: pictures.stored } : {}),
        // told back so the agent can fix it instead of leaving blank boxes in the note
        ...(pictures.web.length ? { not_shown: pictures.web, hint: en(ctx) ? 'Web pictures do not show in a note. Download them into the working folder and use the file path.' : '웹 주소의 그림은 노트에 보이지 않아요. 작업 폴더에 내려받아 그 파일 경로를 쓰세요.' } : {}),
      }),
    );
  },
});

const updateNote = defineTool({
  name: 'update_note',
  description:
    '보관소 메모장에 이미 있는 노트를 고친다 (새 노트를 만들지 않는다). 먼저 search_archive(kind=journal)로 노트를 찾고 read_archive_item으로 읽은 다음, 그 id로 부른다. 고치는 방법은 셋 중 하나만 고른다: (1) append = 노트 끝에 덧붙일 글, (2) old_text + new_text = 노트 안에 꼭 한 번 나오는 글 old_text를 new_text로 바꾼다 (지우려면 new_text를 빈 글로), (3) content = 노트 전체를 새 글로 바꾼다 (첫 줄은 "# 제목"). 사용자가 쓴 다른 부분은 그대로 둔다: 한 부분만 고칠 때는 (1)이나 (2)를 쓴다. 긴 노트(read_archive_item이 truncated로 준 노트)는 (3)으로 바꿀 수 없다. 그림과 토글은 save_note와 같은 방법으로 넣는다. 노트에 있는 "> [!toggle]" 줄은 그대로 둔다. 그림 이름 뒤의 "|crop:…"(잘라 낸 영역)과 "|320"(너비), <mark> 형광펜 표시도 지우거나 바꾸지 않는다.',
  schema: z
    .object({
      id: z.string().trim().min(1).max(64).describe('고칠 노트의 id (search_archive가 준 journal 항목)'),
      append: z.string().min(1).max(NOTE_MAX_CHARS).optional().describe('노트 끝에 덧붙일 글 (마크다운)'),
      old_text: z.string().min(1).max(NOTE_MAX_CHARS).optional().describe('바꿀 글. 노트에 있는 그대로, 꼭 한 번만 나와야 한다'),
      new_text: z.string().max(NOTE_MAX_CHARS).optional().describe('old_text 자리에 들어갈 글'),
      content: z.string().trim().min(1).max(NOTE_MAX_CHARS).optional().describe('노트 전체를 바꿀 새 내용 (마크다운, 첫 줄은 # 제목)'),
    })
    .refine((a) => [a.append !== undefined, a.old_text !== undefined, a.content !== undefined].filter(Boolean).length === 1, {
      message: 'append, old_text(+new_text), content 가운데 하나만 주세요',
    })
    .refine((a) => (a.old_text !== undefined) === (a.new_text !== undefined), { message: 'old_text와 new_text는 함께 주세요' }),
  async handler(ctx, a) {
    const say = (ko: string, eng: string) => fail(en(ctx) ? eng : ko);
    const { data: row } = await ctx.sb.from('notepad_notes').select('id,content,updated_at').eq('id', a.id).eq('user_id', ctx.userId).maybeSingle();
    if (!row) return say('메모장에 그런 노트가 없어요. search_archive(kind=journal)로 id를 다시 찾으세요.', 'No such note in the notepad. Find its id again with search_archive (kind=journal).');
    const before = String(row.content ?? '');

    let draft: string;
    if (a.content !== undefined) {
      // the agent only ever saw the start of a long note: a whole new text would drop the rest
      if (before.length > ARCHIVE_TEXT_CHARS) {
        return say('이 노트는 길어서 통째로 바꿀 수 없어요 (뒷부분을 읽지 못했어요). append나 old_text/new_text로 고치세요.', 'This note is too long to replace whole (its end was never read). Use append or old_text/new_text.');
      }
      draft = a.content;
    } else if (a.append !== undefined) {
      draft = before.trim() ? `${before.replace(/\s+$/, '')}\n\n${a.append.replace(/^\n+/, '')}` : a.append;
    } else {
      const old = a.old_text!;
      const at = before.indexOf(old);
      if (at < 0) return say('노트에서 old_text를 찾지 못했어요. read_archive_item으로 다시 읽고 있는 그대로 옮기세요.', 'old_text is not in the note. Read it again with read_archive_item and copy the text exactly.');
      if (before.indexOf(old, at + 1) >= 0) return say('old_text가 노트에 여러 번 나와요. 앞뒤 글을 더 넣어 한 곳만 가리키게 하세요.', 'old_text appears more than once. Add surrounding text so it points at one place.');
      draft = before.slice(0, at) + (a.new_text ?? '') + before.slice(at + old.length);
    }
    if (draft === before) return say('바뀐 것이 없어요.', 'Nothing would change.');

    // pictures named by a path on this PC go into 저장소 first; the note then points at them
    let content = draft;
    let pictures = { stored: 0, web: [] as string[] };
    try {
      const r = await embedNoteImages(ctx, draft);
      content = r.content;
      pictures = { stored: r.stored, web: r.web };
    } catch (e) {
      if (e instanceof NoteImageError) return fail(e.message);
      throw e;
    }
    const undo = async () => {
      const ids = pictures.stored ? noteImageIds(content).filter((id) => !draft.includes(id)) : [];
      if (ids.length) await ctx.sb.from('storage_files').delete().eq('user_id', ctx.userId).in('id', ids);
    };
    if (content.length > NOTE_MAX_CHARS) {
      await undo();
      return fail(rt(ctx.lang, 'noteSaveFailed', { error: `${content.length} > ${NOTE_MAX_CHARS}` }));
    }
    // only if nobody wrote in the note since it was read here: the user may be typing in it right now
    const { data, error } = await ctx.sb
      .from('notepad_notes')
      .update({ content })
      .eq('id', a.id)
      .eq('user_id', ctx.userId)
      .eq('updated_at', row.updated_at)
      .select('id,updated_at');
    if (error) {
      await undo();
      return fail(rt(ctx.lang, 'noteSaveFailed', { error: error.message }));
    }
    if (!data?.length) {
      await undo();
      return say('방금 누군가 이 노트를 고쳤어요. read_archive_item으로 다시 읽고 한 번 더 시도하세요.', 'The note was just changed by someone else. Read it again with read_archive_item and retry.');
    }
    return ok(
      json({
        id: a.id,
        kind: 'journal',
        title: firstLine(content).replace(/^#+\s*/, ''),
        chars: content.length,
        updated_at: data[0]!.updated_at,
        ...(pictures.stored ? { pictures: pictures.stored } : {}),
        ...(pictures.web.length ? { not_shown: pictures.web, hint: en(ctx) ? 'Web pictures do not show in a note. Download them into the working folder and use the file path.' : '웹 주소의 그림은 노트에 보이지 않아요. 작업 폴더에 내려받아 그 파일 경로를 쓰세요.' } : {}),
      }),
    );
  },
});

export const archiveTools = [searchArchive, readArchiveItem, saveNote, updateNote, searchWiki, readWikiPage];
