import type { StorageFile, StorageFolder } from '@tarry/shared';
import type { ChatAttachment, ChatMessage } from '@/data/ports';

/**
 * Id of the built-in "files from memos" folder. It is not a database row and never a UUID, so it cannot clash
 * with a real folder id; it only ever lives in the view's own state.
 */
export const MEMO_FILES_ID = 'builtin:memo-files';

/** Where the view is: null = top level, MEMO_FILES_ID = the built-in folder, otherwise a real folder id. */
export type Place = string | null;

const byName = (a: StorageFolder, b: StorageFolder) => a.name.localeCompare(b.name);

export function childFolders(folders: readonly StorageFolder[], parentId: string | null): StorageFolder[] {
  return folders.filter((f) => f.parent_id === parentId).sort(byName);
}

/** Newest first, whatever order the list came in. */
export function filesIn(files: readonly StorageFile[], folderId: string | null): StorageFile[] {
  return files.filter((f) => f.folder_id === folderId).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Direct children only: subfolders plus files. */
export function itemCount(folders: readonly StorageFolder[], files: readonly StorageFile[], folderId: string): number {
  return folders.filter((f) => f.parent_id === folderId).length + files.filter((f) => f.folder_id === folderId).length;
}

/** The folder and its ancestors, top level first. Empty for the top level or an unknown id. */
export function folderPath(folders: readonly StorageFolder[], folderId: string | null): StorageFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: StorageFolder[] = [];
  let cur = folderId === null ? undefined : byId.get(folderId);
  while (cur && path.length <= folders.length) {
    path.unshift(cur);
    cur = cur.parent_id === null ? undefined : byId.get(cur.parent_id);
  }
  return path;
}

/** Every folder in tree order (children right after their parent, by name) with its depth, for a move picker. */
export function folderTree(folders: readonly StorageFolder[]): { folder: StorageFolder; depth: number }[] {
  const out: { folder: StorageFolder; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const f of childFolders(folders, parentId)) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 1);
  return out;
}

export interface MemoFile {
  attachment: ChatAttachment;
  /** The note the file belongs to: deleting the file takes it out of that note. */
  message: ChatMessage;
  createdAt: string;
}

/**
 * Every attachment of the notes conversation's messages, newest first. Files still uploading are left out, and so
 * are those that already have a storage entry (`stored` = the transfer ids of the storage files): moving one into
 * a folder makes it leave this list, and deleting that entry brings it back.
 */
export function memoAttachments(messages: readonly ChatMessage[], stored: ReadonlySet<string> = new Set()): MemoFile[] {
  return [...messages]
    .reverse()
    .flatMap((m) => m.attachments.filter((a) => a.transfer !== 'uploading' && !stored.has(a.id)).map((attachment) => ({ attachment, message: m, createdAt: m.createdAt })));
}

/** First 8 characters of a transfer id: the prefix of the copy's name in the received folder. */
export const transferPrefix = (transferId: string) => transferId.slice(0, 8);
