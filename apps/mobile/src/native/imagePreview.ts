import { useEffect, useState } from 'react';
import type { ChatAttachment } from '@/data/ports';
import { useClientRuntime } from '@/data/provider';
import type { ClientRuntime } from '@/data/context';
import { listReceivedFiles, receiveTransfer } from './fileTransfer';

/** Pictures above this size keep the file chip: the preview downloads on its own, so it must stay cheap. */
export const PREVIEW_MAX_BYTES = 20 * 1024 * 1024;

const DRAWN_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const DRAWN_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);

/** Only the formats React Native's Image draws everywhere; HEIC and the like keep the chip (and open in the share sheet). */
export function isPreviewableImage(a: Pick<ChatAttachment, 'name' | 'mimeType' | 'uri' | 'kind'>): boolean {
  const ext = a.name.toLowerCase().split('.').pop() ?? '';
  if (DRAWN_EXT.has(ext)) return true;
  const mime = (a.mimeType ?? '').toLowerCase();
  if (DRAWN_MIME.has(mime)) return true;
  // a picture picked on this phone is already a local file the Image can read, whatever its name says
  return a.kind === 'image' && a.uri !== null && mime === '';
}

export type PreviewState = { status: 'loading' } | { status: 'ready'; uri: string } | { status: 'none' };

/** Transfer id to uri of pictures known to be on disk this session, so a list scroll never lists the folder again. */
const known = new Map<string, string>();
/** One download per picture, however many bubbles ask for it at once. */
const inflight = new Map<string, Promise<string | null>>();

/** Test hook: forget what this session knows. */
export function resetImagePreviewCache(): void {
  known.clear();
  inflight.clear();
}

function cachedUri(id: string): string | null {
  const hit = known.get(id);
  if (hit) return hit;
  try {
    // received files are stored as `<first 8 chars of the transfer id>-<name>`, the same copy "open" uses
    const saved = listReceivedFiles().find((f) => f.uri.includes(`/${id.slice(0, 8)}-`));
    if (saved) known.set(id, saved.uri);
    return saved?.uri ?? null;
  } catch {
    return null;
  }
}

/**
 * Finds the bytes of a picture as a local file: the cached copy first, otherwise one download from the relay.
 * Downloading acknowledges the transfer exactly like "open" does (`receiveTransfer` saves first, then acks), and the
 * saved copy is what the cache is, so each picture is fetched once. Null means "show the chip".
 */
export async function resolveImageUri(a: ChatAttachment, runtime: ClientRuntime | null): Promise<string | null> {
  if (a.uri) return a.uri;
  const hit = cachedUri(a.id);
  if (hit) return hit;
  if (a.transfer === 'expired' || a.transfer === 'failed') return null;
  if (a.size !== null && a.size > PREVIEW_MAX_BYTES) return null;
  if (!runtime?.relay || !runtime.fileKey) return null;
  const running = inflight.get(a.id);
  if (running) return running;
  const { relay, fileKey } = runtime;
  const job = (async () => {
    try {
      const row = await runtime.client.files.getTransfer(a.id);
      if (!row || Date.parse(row.expires_at) <= Date.now() || row.size > PREVIEW_MAX_BYTES) return null;
      const file = await receiveTransfer(relay, row, fileKey);
      known.set(a.id, file.uri);
      return file.uri;
    } catch {
      return null;
    } finally {
      inflight.delete(a.id);
    }
  })();
  inflight.set(a.id, job);
  return job;
}

/** What to draw for an attachment: its picture once the bytes are on this phone, a placeholder while they come. */
export function useImagePreview(a: ChatAttachment): PreviewState {
  const runtime = useClientRuntime();
  const wanted = isPreviewableImage(a);
  const [state, setState] = useState<PreviewState>(() => {
    if (!wanted) return { status: 'none' };
    const now = a.uri ?? known.get(a.id);
    return now ? { status: 'ready', uri: now } : { status: 'loading' };
  });
  useEffect(() => {
    if (!wanted) {
      setState({ status: 'none' });
      return;
    }
    let live = true;
    void resolveImageUri(a, runtime).then((uri) => {
      if (live) setState(uri ? { status: 'ready', uri } : { status: 'none' });
    });
    return () => {
      live = false;
    };
    // `a` changes identity on every list refresh; only these fields decide what to load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, a.id, a.uri, a.transfer, a.size, runtime]);
  return state;
}
