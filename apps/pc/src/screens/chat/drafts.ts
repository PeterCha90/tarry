/**
 * Unsent composer content per conversation. Memory only: it outlives the chat screen but not the app run.
 * A draft with no text and no files is not stored.
 */
export interface Draft {
  text: string;
  files: File[];
}

const drafts = new Map<string, Draft>();

export function getDraft(id: string): Draft {
  const d = drafts.get(id);
  return d ? { text: d.text, files: [...d.files] } : { text: '', files: [] };
}

export function setDraft(id: string, draft: Draft): void {
  if (draft.text === '' && draft.files.length === 0) drafts.delete(id);
  else drafts.set(id, { text: draft.text, files: [...draft.files] });
}

export function clearDraft(id: string): void {
  drafts.delete(id);
}

/** Test seam: the module outlives a single render. */
export function resetDrafts(): void {
  drafts.clear();
}
