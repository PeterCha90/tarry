import type { OutgoingAttachment } from '@/data/ports';

export interface Draft {
  text: string;
  attachments: OutgoingAttachment[];
  /** The agent bubble the draft comments on (댓글), if any. */
  replyToId: string | null;
}

const EMPTY: Draft = { text: '', attachments: [], replyToId: null };

// In memory only: a draft is a convenience while the app is open, not something worth writing to disk.
// The text and files are read once, when the Composer mounts; the comment target is also read live (useSyncExternalStore),
// because it is set from a bubble outside the Composer.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();

export function getDraft(key: string | undefined): Draft {
  return (key ? drafts.get(key) : undefined) ?? EMPTY;
}

function store(key: string, draft: Draft): void {
  if (draft.text.length === 0 && draft.attachments.length === 0 && draft.replyToId === null) drafts.delete(key);
  else drafts.set(key, draft);
}

/** Saves the typed text and files; the comment target is left as it is (it has its own setter). */
export function setDraft(key: string | undefined, draft: Pick<Draft, 'text' | 'attachments'>): void {
  if (!key) return;
  store(key, { ...draft, replyToId: getDraft(key).replyToId });
}

export function setReplyTarget(key: string | undefined, replyToId: string | null): void {
  if (!key || getDraft(key).replyToId === replyToId) return;
  store(key, { ...getDraft(key), replyToId });
  listeners.forEach((l) => l());
}

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function clearAllDrafts(): void {
  drafts.clear();
  listeners.forEach((l) => l());
}
