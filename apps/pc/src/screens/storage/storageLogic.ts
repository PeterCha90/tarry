import type { StorageFile, StorageFolder } from '@tarry/shared';
import type { AttachmentRef, ChatMessage } from '../../data/ports';

/** The relay keeps an uploaded file this long; a storage entry outlives it, the bytes do not. */
const RELAY_TTL_MS = 72 * 3600_000;

/** Where the user is: the top level, a real folder (its id) or the built-in read-only memo folder. */
export const MEMOS = '@memos';
export type StorageLocation = string | null;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export function childFolders(folders: readonly StorageFolder[], parentId: string | null): StorageFolder[] {
  return folders.filter((f) => f.parent_id === parentId).sort(byName);
}

/** Newest first. */
export function filesIn(files: readonly StorageFile[], folderId: string | null): StorageFile[] {
  return files.filter((f) => f.folder_id === folderId).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Folders from the top level down to `id` (inclusive); empty for the top level or an unknown id. */
export function folderPath(folders: readonly StorageFolder[], id: string | null): StorageFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: StorageFolder[] = [];
  for (let cur = id === null ? undefined : byId.get(id); cur && path.length <= folders.length; cur = cur.parent_id === null ? undefined : byId.get(cur.parent_id)) {
    path.unshift(cur);
  }
  return path;
}

/** Every folder in tree order (parents before their children, siblings by name) with its depth (1 = top level). */
export function folderTree(folders: readonly StorageFolder[]): { folder: StorageFolder; depth: number }[] {
  const out: { folder: StorageFolder; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const f of childFolders(folders, parent)) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 1);
  return out;
}

/** Direct children only: subfolders plus files. */
export function itemCount(folders: readonly StorageFolder[], files: readonly StorageFile[], id: string): number {
  return folders.filter((f) => f.parent_id === id).length + files.filter((f) => f.folder_id === id).length;
}

/** One file as the tiles show it, whether it is a storage entry or a memo attachment. */
export interface FileItem {
  key: string;
  name: string;
  size: number;
  mime: string | null;
  createdAt: string;
  /** What the chat attachment code (local copy, relay, download) works with. */
  ref: AttachmentRef;
  /** Present for storage entries; memo attachments have none. */
  entry?: StorageFile;
  /** Present for memo attachments: the note the file belongs to (deleting the file edits that note). */
  messageId?: string;
}

export function storageFileItem(f: StorageFile): FileItem {
  return {
    key: f.id,
    name: f.file_name,
    size: f.size,
    mime: f.mime_type,
    createdAt: f.created_at,
    ref: { id: f.transfer_id, name: f.file_name, size: f.size, mime: f.mime_type, expiresAt: new Date(Date.parse(f.created_at) + RELAY_TTL_MS).toISOString() },
    entry: f,
  };
}

/**
 * Every attachment of the memo conversation, newest message first. Attachments that already have a storage entry
 * (`stored` = their transfer ids) are left out: they live in a folder now, and show up here again if the entry is deleted.
 */
export function memoFileItems(messages: readonly ChatMessage[], stored: ReadonlySet<string> = new Set()): FileItem[] {
  return [...messages]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .flatMap((m) => m.attachments.filter((a) => !stored.has(a.id)).map((a): FileItem => ({ key: `${m.id}:${a.id}`, name: a.name, size: a.size, mime: a.mime, createdAt: m.created_at, ref: a, messageId: m.id })));
}
