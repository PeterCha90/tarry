import { useCallback } from 'react';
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
 * Opens a chat/보관소 attachment in the share sheet: a local file directly, a file already received on this
 * phone from its copy, otherwise download and decrypt it from the relay first. Null without a relay (mock data).
 */
export function useOpenAttachment(): ((a: ChatAttachment) => Promise<void>) | null {
  const runtime = useClientRuntime();
  const toast = useToast();
  const tr = useTr();
  const open = useCallback(
    async (a: ChatAttachment) => {
      if (a.uri) return shareReceivedFile(a.uri);
      const saved = listReceivedFiles().find((f) => f.uri.includes(`/${a.id.slice(0, 8)}-`));
      if (saved) return shareReceivedFile(saved.uri);
      if (a.transfer === 'expired') {
        toast.show({ message: tr('chat.fileExpired'), tone: 'warning' });
        return;
      }
      if (!runtime?.relay || !runtime.fileKey) return;
      try {
        const row = await runtime.client.files.getTransfer(a.id);
        if (!row || Date.parse(row.expires_at) <= Date.now()) {
          toast.show({ message: tr('chat.fileExpired'), tone: 'warning' });
          return;
        }
        const file = await receiveTransfer(runtime.relay, row, runtime.fileKey);
        await shareReceivedFile(file.uri);
      } catch (e) {
        const undecryptable = e instanceof Error && e.message === 'undecryptable';
        toast.show({ message: undecryptable ? tr('errors.noFileKey') : tr('errors.fileReceiveFailed'), tone: 'danger' });
      }
    },
    [runtime, toast, tr],
  );
  return runtime?.relay && runtime.fileKey ? open : null;
}
