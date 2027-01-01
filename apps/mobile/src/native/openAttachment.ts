import { useCallback, useMemo } from 'react';
import { Alert } from 'react-native';
import { useTr } from '@/i18n';
import { isRetainedTransfer } from '@tarry/shared';
import type { ChatAttachment } from '@/data/ports';
import { useClientRuntime } from '@/data/provider';
import { useToast } from '@/ui/Toast';
import type { IconName } from '@/ui/primitives';
import { listReceivedFiles, receiveTransfer, shareReceivedFile } from './fileTransfer';
import { receiving } from './receiving';

/** Icon for a file chip, from its MIME type (falls back to the extension of the name). */
export function attachmentIcon(mimeType: string | null, name: string): IconName {
  const mime = mimeType ?? '';
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'heic', 'webp'].includes(ext)) return 'image-outline';
  if (mime.startsWith('video/') || ['mp4', 'mov', 'm4v'].includes(ext)) return 'videocam-outline';
  if (mime.startsWith('audio/') || ['mp3', 'm4a', 'wav', 'aac'].includes(ext)) return 'musical-notes-outline';
  if (mime.includes('zip') || mime.includes('compressed') || ['zip', 'gz', 'tar', '7z', 'rar'].includes(ext)) return 'archive-outline';
  if (mime === 'application/pdf' || mime.startsWith('text/') || ['pdf', 'txt', 'md', 'csv', 'doc', 'docx', 'hwp'].includes(ext)) return 'document-text-outline';
  return 'document-outline';
}

/** Office and word-processor files: a phone opens them in another app from the share sheet. */
const OFFICE_EXTS = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'hwp', 'hwpx', 'rtf', 'pages', 'numbers', 'key', 'odt', 'ods', 'odp'];

/**
 * A picture or a document: worth having on the phone. Anything else (an installer, an archive, a video, a program)
 * is something to open on the PC, so the phone does not fetch it unless the user asks for it.
 */
export function isDocOrImage(name: string, mimeType: string | null): boolean {
  const icon = attachmentIcon(mimeType, name);
  if (icon === 'image-outline' || icon === 'document-text-outline') return true;
  const ext = name.includes('.') ? (name.toLowerCase().split('.').pop() ?? '') : '';
  return OFFICE_EXTS.includes(ext);
}

/**
 * Asks before fetching a file that is not a picture or a document: it most likely cannot be used on a phone, but the
 * user may still want it there. Resolves to true when they chose to download it.
 */
export function confirmPhoneDownload(name: string, tr: ReturnType<typeof useTr>): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(tr('storage.phoneDownloadTitle'), tr('storage.phoneDownloadBody', { name }), [
      { text: tr('common.cancel'), style: 'cancel', onPress: () => resolve(false) },
      { text: tr('storage.phoneDownload'), onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

/**
 * Where a chat/보관소 attachment is on this phone: a local file directly, a file already received here from its
 * copy, otherwise download and decrypt it from the relay first. Resolves to null after telling the user why the
 * file is not available. The hook is null without a relay (mock data).
 *
 * `opts.onExpired` is for a caller that can bring an expired file back (a storage entry): when the relay no longer
 * has the file it is called instead of showing the expired (or not found) toast, and the result is still null. `opts.quiet`: the
 * user was told about this file before, so another failure says nothing.
 */
export type LocateAttachment = (a: ChatAttachment, opts?: { onExpired?: () => void; quiet?: boolean }) => Promise<string | null>;

export function useAttachmentFile(): LocateAttachment | null {
  const runtime = useClientRuntime();
  const toast = useToast();
  const tr = useTr();
  const locate = useCallback<LocateAttachment>(
    async (a, opts): Promise<string | null> => {
      const expired = () => {
        if (opts?.onExpired) opts.onExpired();
        else toast.show({ message: tr('chat.downloadExpired'), tone: 'warning' });
      };
      const here = onThisPhone(a);
      if (here) return here;
      if (a.transfer === 'expired') {
        expired();
        return null;
      }
      if (!runtime?.relay || !runtime.fileKey) return null;
      let kept = false;
      try {
        const row = await runtime.client.files.getTransfer(a.id);
        if (!row || Date.parse(row.expires_at) <= Date.now()) {
          expired();
          return null;
        }
        kept = isRetainedTransfer(row);
        return (await receiveTransfer(runtime.relay, row, runtime.fileKey)).uri;
      } catch (e) {
        const status = (e as { status?: number } | null)?.status;
        // a kept file the server no longer has: nothing to retry here
        if (kept && (status === 404 || status === 410)) {
          if (opts?.onExpired) opts.onExpired();
          else if (!opts?.quiet) toast.show({ message: tr('storage.notFound'), tone: 'warning' });
          return null;
        }
        // said at the top, where the progress of this download was shown
        if (!opts?.quiet) receiving.notify({ kind: 'failed', undecryptable: e instanceof Error && e.message === 'undecryptable' });
        return null;
      }
    },
    [runtime, toast, tr],
  );
  return runtime?.relay && runtime.fileKey ? locate : null;
}

/** The copy of an attachment already on this phone (picked here, or received before), or null. */
export function onThisPhone(a: ChatAttachment): string | null {
  if (a.uri) return a.uri;
  return listReceivedFiles().find((f) => f.uri.includes(`/${a.id.slice(0, 8)}-`))?.uri ?? null;
}

/**
 * Opens a chat/보관소 attachment in the share sheet (see `useAttachmentFile` for where the file comes from). A file
 * that is not a picture or a document is only fetched after the user confirms they want it on this phone.
 */
export function useOpenAttachment(): ((a: ChatAttachment) => Promise<void>) | null {
  const locate = useAttachmentFile();
  const tr = useTr();
  return useMemo(
    () =>
      locate
        ? async (a: ChatAttachment) => {
            if (!onThisPhone(a) && !isDocOrImage(a.name, a.mimeType) && !(await confirmPhoneDownload(a.name, tr))) return;
            const uri = await locate(a);
            if (uri) await shareReceivedFile(uri);
          }
        : null,
    [locate, tr],
  );
}
