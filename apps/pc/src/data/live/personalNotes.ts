/**
 * Files of the note-to-self chat are kept as 저장소 rows in a personal folder, so that any device can ask for them
 * again. Everything outside comes in through `deps`.
 */
import { storageFileOf } from '@tarry/client';
import type { StorageFile, StorageFolder } from '@tarry/shared';
import type { AttachmentRef, ChatMessage } from '../ports';

export interface PersonalNotesDeps {
  /** Folder name for the current language first, then every language's name. */
  names: { current: string; all: readonly string[] };
  /** The folder id this PC remembers for the signed-in user. */
  saved: { get(): string | null; set(id: string): void };
  listFolders(): Promise<StorageFolder[]>;
  /** Top level. */
  createFolder(name: string): Promise<StorageFolder>;
  listFiles(): Promise<StorageFile[]>;
  addFile(input: { transferId: string; fileName: string; mimeType: string | null; size: number; folderId: string }): Promise<StorageFile>;
  deleteFile(id: string): Promise<void>;
  /** Whether this PC holds a copy of that transfer. */
  hasCopy(transferId: string): Promise<boolean>;
  removeAttachment(messageId: string, transferId: string): Promise<void>;
}

export interface PersonalNotes {
  folder(): Promise<StorageFolder>;
  fileAttachments(attachments: readonly AttachmentRef[]): Promise<void>;
  /** Returns how many were filed. */
  catchUp(messages: readonly ChatMessage[]): Promise<number>;
  /** Whether `catchUp` has still to run: not since `reset()`, or its last run failed. */
  due(): boolean;
  chatDeleted(attachments: readonly AttachmentRef[]): Promise<void>;
  /** False when the file is still on a note, so that the caller does not delete it. Never rejects. */
  storageDeleted(file: StorageFile, messages: readonly ChatMessage[]): Promise<boolean>;
  /** Call on an account change. */
  reset(): void;
}

/** The saved folder if it is still there, else the oldest one with one of the names; top level only. */
export function personalFolderOf(folders: readonly StorageFolder[], names: readonly string[], savedId: string | null): StorageFolder | undefined {
  const top = folders.filter((f) => f.parent_id === null);
  // the database holds folder names unique by lower(name), so another case is the same name
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  return (
    top.find((f) => f.id === savedId) ??
    top.filter((f) => wanted.has(f.name.toLowerCase())).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0]
  );
}

/** Another PC filed the same transfer first. */
function isAlreadyFiled(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === '23505' || err?.cause?.code === '23505';
}

export function createPersonalNotes(deps: PersonalNotesDeps): PersonalNotes {
  // moves on reset(), so that work started for the previous account stops writing
  let epoch = 0;
  let finding: Promise<StorageFolder> | null = null;
  let caughtUp = false;

  const assertCurrent = (started: number) => {
    if (started !== epoch) throw new Error('account changed');
  };

  async function findOrCreate(started: number): Promise<StorageFolder> {
    const lookUp = async () => {
      const folders = await deps.listFolders();
      assertCurrent(started);
      return personalFolderOf(folders, deps.names.all, deps.saved.get());
    };
    let found = await lookUp();
    if (!found) {
      try {
        found = await deps.createFolder(deps.names.current);
      } catch (e) {
        // the name may just have been taken by another PC
        found = await lookUp();
        if (!found) throw e;
      }
    }
    assertCurrent(started);
    deps.saved.set(found.id);
    return found;
  }

  function folder(): Promise<StorageFolder> {
    if (finding) return finding;
    const p: Promise<StorageFolder> = findOrCreate(epoch).finally(() => {
      if (finding === p) finding = null;
    });
    finding = p;
    return p;
  }

  /** Files those without a row that pass `wanted`. One failure does not stop the others. */
  async function file(attachments: readonly AttachmentRef[], wanted: (a: AttachmentRef) => Promise<boolean>) {
    const started = epoch;
    const result = { filed: 0, failed: false };
    try {
      if (attachments.length === 0) return result;
      const files = await deps.listFiles();
      const unique = new Map(attachments.map((a) => [a.id, a]));
      let folderId: string | null = null;
      for (const a of unique.values()) {
        assertCurrent(started);
        if (storageFileOf(a.id, files)) continue;
        try {
          if (!(await wanted(a))) continue;
          assertCurrent(started);
          folderId ??= (await folder()).id;
          assertCurrent(started);
          await deps.addFile({ transferId: a.id, fileName: a.name, mimeType: a.mime, size: a.size, folderId });
          result.filed += 1;
        } catch (e) {
          if (!isAlreadyFiled(e)) result.failed = true;
        }
      }
    } catch {
      result.failed = true;
    }
    return result;
  }

  return {
    folder,

    async fileAttachments(attachments) {
      await file(attachments, async () => true);
    },

    due: () => !caughtUp,

    async catchUp(messages) {
      const attachments = messages.flatMap((m) => m.attachments);
      // nothing to look at may only mean the messages have not loaded yet
      if (caughtUp || attachments.length === 0) return 0;
      caughtUp = true;
      const started = epoch;
      const { filed, failed } = await file(attachments, (a) => deps.hasCopy(a.id));
      if (failed && started === epoch) caughtUp = false;
      return filed;
    },

    async chatDeleted(attachments) {
      const started = epoch;
      try {
        const own = personalFolderOf(await deps.listFolders(), deps.names.all, deps.saved.get());
        if (!own) return;
        const files = await deps.listFiles();
        for (const a of attachments) {
          assertCurrent(started);
          const row = storageFileOf(a.id, files);
          if (row?.folder_id === own.id) await deps.deleteFile(row.id).catch(() => undefined);
        }
      } catch {
        /* the row stays */
      }
    },

    async storageDeleted(file, messages) {
      const started = epoch;
      let removed = true;
      for (const m of messages) {
        for (const a of m.attachments) {
          if (started !== epoch) return false;
          if (a.id !== file.transfer_id && a.id !== file.origin_transfer_id) continue;
          await deps.removeAttachment(m.id, a.id).catch(() => void (removed = false));
        }
      }
      return removed;
    },

    reset() {
      epoch += 1;
      finding = null;
      caughtUp = false;
    },
  };
}
