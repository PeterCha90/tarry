// Raw sources of the wiki: 보관소 memos, journal entries, stored files, remembered conversations. Read only.
// Every query is filtered by user_id; nothing here writes to a table.
import { createHash } from 'node:crypto';
import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { wikiSourceId, type WikiSourceKind } from '@tarry/shared';
import { attachmentKind, isTransferId } from '../attachments.js';
import { errMessage, type Logger } from '../log.js';
import type { MemoryService } from '../memory/service.js';
import { splitPage } from '../memory/summary.js';
import type { Sb } from '../supabase.js';

/** Most of a file read for its text. */
export const FILE_READ_BYTES = 200 * 1024;
const PAGE = 500;
const MAX_PAGES = 20;

export interface LoadedSource {
  title?: string;
  text: string;
}

export interface RawSource {
  /** Wiki node id: `sources/<kind>/<key>`. */
  id: string;
  kind: WikiSourceKind;
  /** Changes whenever the source changed. */
  fingerprint: string;
  /** For ordering (newest first) and the page's `updated`. */
  updatedAt: string;
  /** Short hint for logs and for a plain page's title. */
  hint: string;
  /** Where the raw source lives. */
  origin: string;
  load(): Promise<LoadedSource | null>;
}

export interface SourceDeps {
  sb: Sb;
  userId: string;
  memory?: Pick<MemoryService, 'ready' | 'list' | 'readPage'>;
  attachmentsDir: string;
  /** Where the PC app saves files (`~/Downloads/Tarry`). */
  downloadsDir?: string;
  log: Logger;
}

export interface SourceListing {
  sources: RawSource[];
  /** Kinds that were listed completely: only these may remove pages of sources that are gone. */
  complete: Set<WikiSourceKind>;
}

const sha = (s: string, n = 16) => createHash('sha1').update(s).digest('hex').slice(0, n);

/** Key of a remembered conversation's page: 16 hex of the sha1 of its ai-memory path. */
export const chatKey = (path: string): string => sha(path);

const firstLine = (s: string, max = 60): string => {
  const line = s.split('\n').map((l) => l.replace(/^[#>\-*\s]+/, '').trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
export { firstLine };

/** All rows of a query, page by page (PostgREST returns at most 1000 rows at once). */
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, capped?: { hit: boolean }): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await build(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
  if (capped) capped.hit = true;
  return out;
}

/** The names of the files on a memo, from the PC's copies, else from 저장소's rows for the same transfer. */
export async function attachmentNames(d: Pick<SourceDeps, 'sb' | 'userId' | 'attachmentsDir'>, ids: readonly string[]): Promise<string[]> {
  const names: string[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    let found: string | undefined;
    if (isTransferId(id)) {
      try {
        found = (await readdir(join(d.attachmentsDir, id))).sort().find((n) => !n.startsWith('.'));
      } catch {
        /* no local copy */
      }
    }
    if (found) names.push(found);
    else missing.push(id);
  }
  if (missing.length) {
    const { data } = await d.sb.from('storage_files').select('file_name').eq('user_id', d.userId).in('transfer_id', missing);
    for (const r of data ?? []) if (typeof r.file_name === 'string') names.push(r.file_name);
  }
  return names;
}

const TEXT_MIME = /^(text\/|application\/(json|xml|x-yaml|yaml|toml|x-sh|javascript))/i;

export function isTextLike(name: string, mime: string | null | undefined): boolean {
  return attachmentKind(name) === 'text' || (!!mime && TEXT_MIME.test(mime));
}

/** The PC's plain copy of a stored file, if there is one: `<attachmentsDir>/<transferId>/<name>` or `<downloadsDir>/<name>`. */
export async function findLocalCopy(
  d: Pick<SourceDeps, 'attachmentsDir' | 'downloadsDir'>,
  transferId: string | null | undefined,
  fileName: string,
): Promise<{ path: string; size: number } | null> {
  const name = basename(fileName.replace(/\\/g, '/'));
  if (!name || name === '.' || name === '..' || name.startsWith('.')) return null;
  const candidates: string[] = [];
  if (transferId && isTransferId(transferId)) candidates.push(join(d.attachmentsDir, transferId, name));
  candidates.push(join(d.downloadsDir ?? join(homedir(), 'Downloads', 'Tarry'), name));
  for (const p of candidates) {
    try {
      const s = await stat(p);
      if (s.isFile()) return { path: p, size: s.size };
    } catch {
      /* try the next place */
    }
  }
  return null;
}

/** First `FILE_READ_BYTES` of a file as text; null when it cannot be read or looks binary. */
export async function readTextHead(path: string): Promise<string | null> {
  let fh;
  try {
    fh = await open(path, 'r');
    const buf = Buffer.alloc(FILE_READ_BYTES);
    const { bytesRead } = await fh.read(buf, 0, FILE_READ_BYTES, 0);
    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) return null;
    return slice.toString('utf8');
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

// ---- listing --------------------------------------------------------------

async function listMemos(d: SourceDeps, capped: { hit: boolean }): Promise<RawSource[]> {
  const conv = await d.sb.from('conversations').select('id').eq('user_id', d.userId).eq('kind', 'notes').maybeSingle();
  if (conv.error) throw new Error(conv.error.message);
  if (!conv.data) return [];
  const convId = conv.data.id as string;
  const rows = await fetchAll<Record<string, any>>((from, to) =>
    d.sb
      .from('messages')
      .select('id,created_at,edited_at,attachment_transfer_ids')
      .eq('user_id', d.userId)
      .eq('conversation_id', convId)
      .eq('role', 'user')
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to) as never,
    capped,
  );
  return rows.map((r): RawSource => {
    const atts: string[] = Array.isArray(r.attachment_transfer_ids) ? r.attachment_transfer_ids : [];
    const at = String(r.edited_at ?? r.created_at ?? '');
    return {
      id: wikiSourceId('memo', r.id),
      kind: 'memo',
      fingerprint: `${at}|${atts.join(',')}`,
      updatedAt: at,
      hint: 'memo',
      origin: `messages/${r.id}`,
      async load() {
        const { data } = await d.sb.from('messages').select('content,attachment_transfer_ids').eq('id', r.id).eq('user_id', d.userId).maybeSingle();
        if (!data) return null;
        const names = await attachmentNames(d, Array.isArray(data.attachment_transfer_ids) ? data.attachment_transfer_ids : []);
        const content = typeof data.content === 'string' ? data.content : '';
        const text = [content.trim(), names.length ? `(첨부 / attachments: ${names.join(', ')})` : ''].filter(Boolean).join('\n\n');
        return text ? { text } : null;
      },
    };
  });
}

async function listJournal(d: SourceDeps, capped: { hit: boolean }): Promise<RawSource[]> {
  const rows = await fetchAll<Record<string, any>>((from, to) =>
    d.sb.from('notepad_notes').select('id,updated_at,head').eq('user_id', d.userId).order('updated_at', { ascending: false }).order('id').range(from, to) as never,
    capped,
  );
  return rows
    .filter((r) => typeof r.head !== 'string' || r.head.trim() !== '')
    .map(
      (r): RawSource => ({
        id: wikiSourceId('journal', r.id),
        kind: 'journal',
        fingerprint: String(r.updated_at ?? ''),
        updatedAt: String(r.updated_at ?? ''),
        hint: typeof r.head === 'string' ? firstLine(r.head) : 'journal',
        origin: `notepad_notes/${r.id}`,
        async load() {
          const { data } = await d.sb.from('notepad_notes').select('content').eq('id', r.id).eq('user_id', d.userId).maybeSingle();
          const text = typeof data?.content === 'string' ? data.content.trim() : '';
          return text ? { text } : null;
        },
      }),
    );
}

async function listFiles(d: SourceDeps, capped: { hit: boolean }): Promise<RawSource[]> {
  const folders = await fetchAll<Record<string, any>>((from, to) => d.sb.from('storage_folders').select('id,name').eq('user_id', d.userId).range(from, to) as never);
  const folderName = new Map(folders.map((f) => [f.id as string, String(f.name)]));
  const rows = await fetchAll<Record<string, any>>((from, to) =>
    d.sb
      .from('storage_files')
      .select('id,folder_id,transfer_id,file_name,mime_type,size,updated_at')
      .eq('user_id', d.userId)
      .order('updated_at', { ascending: false })
      .order('id')
      .range(from, to) as never,
    capped,
  );
  const out: RawSource[] = [];
  for (const r of rows) {
    const name = String(r.file_name ?? '');
    const folder = r.folder_id ? (folderName.get(r.folder_id) ?? '') : '';
    const textLike = isTextLike(name, r.mime_type);
    const local = textLike ? await findLocalCopy(d, r.transfer_id, name) : null;
    out.push({
      id: wikiSourceId('file', r.id),
      kind: 'file',
      // a text copy that shows up later (or changes size) makes the file worth reading again
      fingerprint: `${r.updated_at ?? ''}|${r.size ?? 0}|${folder}|${local ? `t${local.size}` : 't0'}`,
      updatedAt: String(r.updated_at ?? ''),
      hint: name,
      origin: `storage_files/${r.id}`,
      async load() {
        const meta = [
          `파일 이름 / file name: ${name}`,
          `종류 / type: ${r.mime_type ?? attachmentKind(name)}`,
          `크기 / size: ${r.size ?? 0} bytes`,
          folder ? `폴더 / folder: ${folder}` : '',
        ].filter(Boolean);
        let content: string | null = null;
        if (local) content = await readTextHead(local.path);
        return { title: name, text: [...meta, ...(content?.trim() ? ['', content] : [])].join('\n') };
      },
    });
  }
  return out;
}

async function listChats(d: SourceDeps): Promise<RawSource[]> {
  const mem = d.memory;
  if (!mem || !mem.ready) throw new Error('memory not ready');
  const { items } = await mem.list(100);
  const out: RawSource[] = [];
  for (const h of items) {
    const path = h.path;
    if (!path || !/(^|\/)conversations\//.test(path) || /(^|\/)handoffs\//.test(path)) continue;
    const at = h.updatedAt ?? '';
    out.push({
      id: wikiSourceId('chat', chatKey(path)),
      kind: 'chat',
      // the page's time is left out: writing its summary back changes the time, not what the wiki reads from it
      fingerprint: `|${path}`,
      updatedAt: at,
      hint: h.title ?? 'chat',
      origin: `memory/${path}`,
      async load() {
        const page = await mem.readPage(path);
        if (!page || page.kind === 'handoff') return null;
        const parts = splitPage(page.body);
        const text = parts.rest.trim();
        return text ? { ...(parts.title ? { title: parts.title } : {}), text: parts.description ? `${parts.description}\n\n${text}` : text } : null;
      },
    });
  }
  return out;
}

/**
 * Every raw source the wiki can learn from. A kind that cannot be listed (database error, ai-memory not up) is left
 * out of `complete`, so its existing pages are not mistaken for removed sources.
 */
export async function listSources(d: SourceDeps): Promise<SourceListing> {
  const sources: RawSource[] = [];
  const complete = new Set<WikiSourceKind>();
  const kinds: Array<[WikiSourceKind, (d: SourceDeps, capped: { hit: boolean }) => Promise<RawSource[]>]> = [
    ['memo', listMemos],
    ['journal', listJournal],
    ['file', listFiles],
    ['chat', (d) => listChats(d)],
  ];
  for (const [kind, fn] of kinds) {
    try {
      const capped = { hit: false };
      sources.push(...(await fn(d, capped)));
      // ai-memory lists only its newest pages: a chat page missing from the list is not a deleted one;
      // a kind that hit the row cap is not fully listed either
      if (kind !== 'chat' && !capped.hit) complete.add(kind);
    } catch (e) {
      if (kind !== 'chat') d.log.warn(`wiki: could not list ${kind} sources`, errMessage(e));
      else d.log.debug('wiki: no chat sources', errMessage(e));
    }
  }
  return { sources, complete };
}
