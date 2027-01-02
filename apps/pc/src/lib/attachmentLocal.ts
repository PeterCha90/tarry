import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errMessage, useToast } from '../components/ui';
import type { AttachmentRef, TarryClient } from '../data/ports';
import { useNative, useTarryClient } from '../data/provider';
import { t as tr } from '../i18n';
import type { NativeApi } from '../native/bridge';

const THUMB_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);
const THUMB_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MIME_BY_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Only formats a webview `<img>` renders (no heic): everything else stays a chip. */
export function isThumbImage(name: string, mime: string | null | undefined): boolean {
  return THUMB_EXT.test(name) || (!!mime && THUMB_MIME.has(mime.toLowerCase()));
}

/** What this PC knows about a transfer: the name of the copy it kept and, for images, an object URL of the bytes. */
export interface LocalEntry {
  name: string;
  local: boolean;
  url: string | null;
  refs: number;
}

const MAX_ENTRIES = 40;
/** Settled lookups by transfer id. Misses are never kept: a copy can still arrive (a send or a sweep in flight). */
const entries = new Map<string, LocalEntry>();
const pending = new Map<string, Promise<LocalEntry | null>>();

/** Drops the oldest entries nobody shows right now, revoking their object URLs. */
function trimEntries() {
  for (const [id, e] of entries) {
    if (entries.size <= MAX_ENTRIES) return;
    if (e.refs > 0) continue;
    if (e.url) URL.revokeObjectURL(e.url);
    entries.delete(id);
  }
}

/** Test seam: forget everything (the module outlives a single render). */
export function resetAttachmentCache() {
  for (const e of entries.values()) if (e.url) URL.revokeObjectURL(e.url);
  entries.clear();
  pending.clear();
}

/** The type to hand an `<img>`: the file name's ending first, then what the sender reported. */
export function imageMime(name: string, mime: string | null | undefined): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? mime ?? 'application/octet-stream';
}

/** null where object URLs do not exist (a test DOM): the tile then falls back to its icon instead of throwing. */
function objectUrl(bytes: Uint8Array, name: string, mime: string | null | undefined): string | null {
  if (typeof URL.createObjectURL !== 'function') return null;
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: imageMime(name, mime) }));
}

/**
 * Looks a transfer up on this PC (the copy the app kept), then, for an image that is not expired, on the relay.
 * Settled hits are shared by every row showing the same transfer.
 */
function lookup(a: AttachmentRef, expired: boolean, native: NativeApi, client: TarryClient, generic: string): Promise<LocalEntry | null> {
  const hit = entries.get(a.id);
  if (hit) return Promise.resolve(hit);
  const inFlight = pending.get(a.id);
  if (inFlight) return inFlight;
  const p = (async () => {
    const local = await native.readAttachment(a.id).catch(() => null);
    if (local) {
      const url = isThumbImage(local.name, a.mime) ? objectUrl(local.bytes, local.name, a.mime) : null;
      return { name: local.name, local: true, url, refs: 0 };
    }
    if (a.name !== generic && isThumbImage(a.name, a.mime) && !expired) {
      const f = await client.chat.fetchAttachment(a).catch(() => null);
      if (f) return { name: f.name, local: false, url: objectUrl(f.bytes, f.name, a.mime), refs: 0 };
    }
    return null;
  })()
    .then((e) => {
      if (e) entries.set(a.id, e);
      return e;
    })
    .finally(() => pending.delete(a.id));
  pending.set(a.id, p);
  return p;
}

/** The local facts for one attachment, or null while loading / when this PC has nothing. Holds a reference while shown. */
export function useLocalEntry(a: AttachmentRef, expired: boolean, wanted: boolean): { entry: LocalEntry | null; loading: boolean } {
  const native = useNative();
  const client = useTarryClient();
  const [, force] = useState(0);
  const [done, setDone] = useState(() => entries.has(a.id));
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    let held: LocalEntry | null = null;
    void lookup(a, expired, native, client, tr('chat.attachment')).then((e) => {
      if (e) {
        e.refs++;
        held = e;
        if (!alive) {
          e.refs--;
          held = null;
          trimEntries();
          return;
        }
      }
      if (alive) {
        setDone(true);
        force((n) => n + 1);
      }
    });
    return () => {
      alive = false;
      if (held) {
        held.refs--;
        trimEntries();
      }
    };
    // a lookup is per transfer; `expired` only matters for the first one
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id, wanted]);
  const entry = wanted ? (entries.get(a.id) ?? null) : null;
  return { entry, loading: wanted && !done };
}


/**
 * Click-to-open for any attachment: take the bytes (this PC's copy first, then the relay), save them to Downloads
 * and reveal the file, so the click visibly does something. Shared by chat chips and 저장소 tiles.
 */
export function useAttachmentDownload(): { busy: boolean; download: (a: AttachmentRef) => Promise<void> } {
  const { t } = useTranslation();
  const client = useTarryClient();
  const native = useNative();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const download = useCallback(
    async (a: AttachmentRef) => {
      setBusy(true);
      try {
        const file = await client.chat.fetchAttachment(a, { restore: true });
        const path = await native.saveDownload(file.name, file.bytes);
        toast.show(t('chat.fileSaved', { name: file.name }));
        // a toast alone looked like nothing happened: point at the file
        await native.revealDownload(path).catch(() => undefined);
      } catch (e) {
        toast.show(errMessage(e, t('chat.downloadFailed')), 'danger');
      } finally {
        setBusy(false);
      }
    },
    [client, native, toast, t],
  );
  return { busy, download };
}
