import type { StorageFile, StorageFolder } from '@tarry/shared';
import type { AttachmentRef } from '../../data/ports';

/** Where the user is: the top level (null) or a folder id. */
export type StorageLocation = string | null;

/** The narrowest board that fits chat (240), tree (160) and files (260): the CSS track minimums. */
const THREE_COLUMNS_W = 660;

/**
 * Which side columns show. A narrow board collapses the chat whatever was saved; expanding it by hand there
 * takes the tree's place.
 */
export function storageColumns(width: number, savedCollapsed: boolean, expandedByHand: boolean): { chat: boolean; tree: boolean } {
  if (width >= THREE_COLUMNS_W) return { chat: !savedCollapsed, tree: true };
  return { chat: expandedByHand, tree: !expandedByHand };
}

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

/** One stored file as the tiles show it. */
export interface FileItem {
  key: string;
  name: string;
  size: number;
  mime: string | null;
  createdAt: string;
  /** What the chat attachment code (local copy, relay, download) works with. */
  ref: AttachmentRef;
  entry: StorageFile;
}

export function storageFileItem(f: StorageFile): FileItem {
  return {
    key: f.id,
    name: f.file_name,
    size: f.size,
    mime: f.mime_type,
    createdAt: f.created_at,
    ref: { id: f.transfer_id, name: f.file_name, size: f.size, mime: f.mime_type },
    entry: f,
  };
}
