/**
 * Files this phone is receiving right now (download from the relay, decryption, saving). Receiving runs in the
 * background, so this is what tells the user it is happening: `ReceivingBanner` draws it.
 */
export interface ReceivingFile {
  id: string;
  name: string;
  /** Bytes downloaded so far and the expected total (0 until the size is known). */
  loaded: number;
  total: number;
}

/**
 * How a background receive ended, shown in the same place as its progress (the top of the screen) so the user does
 * not have to look in two places. `uri` lets the notice offer to open the file.
 */
export type ReceivedNotice =
  | { id: number; kind: 'done'; name: string; uri: string }
  | { id: number; kind: 'failed'; undecryptable: boolean };

type NoticeInput = { kind: 'done'; name: string; uri: string } | { kind: 'failed'; undecryptable: boolean };

const MIN_INTERVAL_MS = 120;

let files: ReceivingFile[] = [];
let notice: ReceivedNotice | null = null;
let noticeSeq = 0;
let lastEmit = 0;
const listeners = new Set<() => void>();

const emit = () => {
  lastEmit = Date.now();
  listeners.forEach((l) => l());
};

export const receiving = {
  start(id: string, name: string, total: number): void {
    files = [...files.filter((f) => f.id !== id), { id, name, loaded: 0, total }];
    emit();
  },
  /** Progress is frequent (every network chunk): screens are told a few times a second at most. */
  progress(id: string, loaded: number, total: number): void {
    if (!files.some((f) => f.id === id)) return;
    files = files.map((f) => (f.id === id ? { ...f, loaded, total: total || f.total } : f));
    if (Date.now() - lastEmit >= MIN_INTERVAL_MS || loaded >= total) emit();
  },
  end(id: string): void {
    if (!files.some((f) => f.id === id)) return;
    files = files.filter((f) => f.id !== id);
    emit();
  },
  /** Replaces any notice on screen. */
  notify(input: NoticeInput): void {
    noticeSeq += 1;
    notice = { ...input, id: noticeSeq };
    emit();
  },
  /** Takes the notice down, unless a newer one has replaced it. */
  clearNotice(id: number): void {
    if (notice?.id !== id) return;
    notice = null;
    emit();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: (): ReceivingFile[] => files,
  getNotice: (): ReceivedNotice | null => notice,
};

/** Share of the bytes received over every file in the list, 0..1, or null while no size is known. */
export function receivedFraction(list: ReceivingFile[]): number | null {
  const total = list.reduce((n, f) => n + f.total, 0);
  if (total <= 0) return null;
  return Math.min(1, list.reduce((n, f) => n + Math.min(f.loaded, f.total), 0) / total);
}
