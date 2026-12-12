import { useCallback, useMemo } from 'react';
import { useTr } from '@/i18n';
import type { ChatAttachment } from '@/data/ports';
import { useClientRuntime } from '@/data/provider';
import { useToast } from '@/ui/Toast';
import type { IconName } from '@/ui/primitives';
import { listReceivedFiles, receiveTransfer, shareReceivedFile } from './fileTransfer';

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

/**
 * Where a chat/보관소 attachment is on this phone: a local file directly, a file already received here from its
 * copy, otherwise download and decrypt it from the relay first. Resolves to null after telling the user why the
 * file is not available. The hook is null without a relay (mock data).
 *
 * `opts.onExpired` is for a caller that can bring an expired file back (a storage entry): when the relay no longer
 * has the file it is called instead of showing the expired toast, and the result is still null.
 */
export type LocateAttachment = (a: ChatAttachment, opts?: { onExpired?: () => void }) => Promise<string | null>;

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
      if (a.uri) return a.uri;
      const saved = listReceivedFiles().find((f) => f.uri.includes(`/${a.id.slice(0, 8)}-`));
      if (saved) return saved.uri;
      if (a.transfer === 'expired') {
        expired();
        return null;
      }
      if (!runtime?.relay || !runtime.fileKey) return null;
      try {
        const row = await runtime.client.files.getTransfer(a.id);
        if (!row || Date.parse(row.expires_at) <= Date.now()) {
          expired();
          return null;
        }
        return (await receiveTransfer(runtime.relay, row, runtime.fileKey)).uri;
      } catch (e) {
        const undecryptable = e instanceof Error && e.message === 'undecryptable';
        toast.show({ message: undecryptable ? tr('errors.noFileKey') : tr('errors.fileReceiveFailed'), tone: 'danger' });
        return null;
      }
    },
    [runtime, toast, tr],
  );
  return runtime?.relay && runtime.fileKey ? locate : null;
}

/** Opens a chat/보관소 attachment in the share sheet (see `useAttachmentFile` for where the file comes from). */
export function useOpenAttachment(): ((a: ChatAttachment) => Promise<void>) | null {
  const locate = useAttachmentFile();
  return useMemo(
    () =>
      locate
        ? async (a: ChatAttachment) => {
            const uri = await locate(a);
            if (uri) await shareReceivedFile(uri);
          }
        : null,
    [locate],
  );
}
