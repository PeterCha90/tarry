import type { OutgoingAttachment } from '@/data/ports';

export interface Draft {
  text: string;
  attachments: OutgoingAttachment[];
}

const EMPTY: Draft = { text: '', attachments: [] };

// In memory only: a draft is a convenience while the app is open, not something worth writing to disk.
// It is a plain map rather than a store because only the Composer reads it, once, when it mounts.
const drafts = new Map<string, Draft>();

export function getDraft(key: string | undefined): Draft {
  return (key ? drafts.get(key) : undefined) ?? EMPTY;
}

export function setDraft(key: string | undefined, draft: Draft): void {
  if (!key) return;
  if (draft.text.length === 0 && draft.attachments.length === 0) drafts.delete(key);
  else drafts.set(key, draft);
}

export function clearAllDrafts(): void {
  drafts.clear();
}
