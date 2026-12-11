import type { AttachmentRef } from '../../data/ports';

/** Sends one file to the relay ahead of its message and reports how far it is. Aborting `signal` stops it. */
export type Uploader = (file: File, onProgress: (sent: number, total: number) => void, signal: AbortSignal) => Promise<AttachmentRef>;

export interface UploadJob {
  status: 'uploading' | 'done' | 'error';
  sent: number;
  total: number;
  /** Settles with the upload. The composer awaits it when the message is sent. */
  promise: Promise<AttachmentRef>;
  /** Stops an upload that is still running; `promise` then rejects. No effect once it is done. */
  cancel: () => void;
}

/**
 * Uploads that started when a file was attached, by file. Kept outside the composer because the composer is
 * remounted per conversation: a file in a draft must not be uploaded a second time when its room is opened again.
 */
const jobs = new WeakMap<File, UploadJob>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}

export function subscribeUploads(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const uploadsVersion = (): number => version;

export const uploadOf = (file: File): UploadJob | undefined => jobs.get(file);

/** Starts the upload of a file, or returns the one already running or done. A failed one is tried again. */
export function startUpload(file: File, upload: Uploader): UploadJob {
  const cur = jobs.get(file);
  if (cur && cur.status !== 'error') return cur;
  const abort = new AbortController();
  const job: UploadJob = { status: 'uploading', sent: 0, total: file.size, promise: null as unknown as Promise<AttachmentRef>, cancel: () => abort.abort() };
  job.promise = upload(
    file,
    (sent, total) => {
      job.sent = sent;
      job.total = total;
      changed();
    },
    abort.signal,
  ).then(
    (ref) => {
      job.status = 'done';
      changed();
      return ref;
    },
    (e) => {
      job.status = 'error';
      changed();
      throw e;
    },
  );
  // nobody may be waiting yet: the failure is shown on the chip and reported when the message is sent
  job.promise.catch(() => undefined);
  jobs.set(file, job);
  changed();
  return job;
}

export function forgetUpload(file: File): void {
  jobs.delete(file);
}
