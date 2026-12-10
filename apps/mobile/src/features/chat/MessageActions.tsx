import { useCallback, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert } from 'react-native';
import { useTr } from '@/i18n';
import type { ChatAttachment, ChatMessage, Result } from '@/data/ports';
import { haptic } from '@/native/haptics';
import { ListRow } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';

/** Only the user's own, delivered messages with text can be edited. */
export function canEditMessage(m: ChatMessage): boolean {
  return m.role === 'user' && m.content.trim().length > 0 && m.status !== 'error' && m.delivery !== 'failed' && !m.id.startsWith('local:');
}

/**
 * A bubble that can be commented on (댓글): the agent's finished answer, or the user's own message once it is
 * stored (the comment points at its id). It needs text, and it must not be an error or a failed send.
 */
export function canReplyTo(m: ChatMessage): boolean {
  if (m.role !== 'agent' && m.role !== 'user') return false;
  if (m.role === 'user' && m.delivery === 'failed') return false;
  return m.status === 'complete' && m.content.trim().length > 0 && !m.id.startsWith('local:') && !m.id.startsWith('run:');
}

/** A file of the user's own message that can be deleted (sent, not still uploading). */
export function canDeleteAttachment(m: ChatMessage, a: ChatAttachment): boolean {
  return m.role === 'user' && !m.id.startsWith('local:') && a.transfer !== 'uploading';
}

/**
 * Long-press menus for the user's own messages (chat and 보관소): edit the text, or delete one file.
 * Editing happens in the chat composer, not in a sheet: `editTarget` is the message being edited, the composer
 * shows its text and calls `saveEdit` / `cancelEdit`.
 * With `hideAttachment` (보관소) the file menu also offers to hide a file from the notes: it stays in 저장소 only.
 * With `deleteMessage` (보관소 only) the message menu also offers to delete the whole note, after a confirmation.
 */
export function useMessageEditing(
  editMessage: (id: string, text: string) => Promise<Result>,
  deleteAttachment?: (messageId: string, attachmentId: string) => Promise<Result>,
  onReply?: (m: ChatMessage) => void,
  hideAttachment?: (messageId: string, attachment: ChatAttachment) => Promise<Result>,
  deleteMessage?: (messageId: string) => Promise<Result>,
): {
  onEdit: (m: ChatMessage) => void;
  onAgentMenu?: (m: ChatMessage) => void;
  onFileMenu?: (m: ChatMessage, a: ChatAttachment) => void;
  editTarget: ChatMessage | null;
  /** Resolves true when edit mode is over (saved, or nothing changed); false when the text was not saved. */
  saveEdit: (text: string) => Promise<boolean>;
  cancelEdit: () => void;
  element: ReactNode;
} {
  const toast = useToast();
  const tr = useTr();
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [fileMenu, setFileMenu] = useState<{ message: ChatMessage; attachment: ChatAttachment } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [hiding, setHiding] = useState(false);

  const hideFile = async () => {
    if (!fileMenu || !hideAttachment || hiding || deleting) return;
    setHiding(true);
    const res = await hideAttachment(fileMenu.message.id, fileMenu.attachment);
    setHiding(false);
    setFileMenu(null);
    if (res.ok) {
      haptic.success();
      toast.show({ message: tr('chat.fileHidden') });
    } else {
      haptic.error();
      toast.show({ message: res.error, tone: 'danger' });
    }
  };

  const removeFile = async () => {
    if (!fileMenu || !deleteAttachment || deleting || hiding) return;
    setDeleting(true);
    const res = await deleteAttachment(fileMenu.message.id, fileMenu.attachment.id);
    setDeleting(false);
    setFileMenu(null);
    if (res.ok) {
      haptic.success();
      toast.show({ message: tr('chat.fileDeleted') });
    } else {
      haptic.error();
      toast.show({ message: res.error, tone: 'danger' });
    }
  };

  const confirmDeleteNote = (m: ChatMessage) => {
    setMenuFor(null);
    Alert.alert(tr('chat.deleteNoteTitle'), tr('chat.deleteNoteBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: async () => {
          haptic.warning();
          const res = await deleteMessage!(m.id);
          if (!res.ok) {
            haptic.error();
            toast.show({ message: res.error || tr('chat.deleteNoteFailed'), tone: 'danger' });
          }
        },
      },
    ]);
  };

  const startEdit = (m: ChatMessage) => {
    setMenuFor(null);
    setEditing(m);
  };
  const cancelEdit = useCallback(() => setEditing(null), []);
  const saveEdit = async (raw: string): Promise<boolean> => {
    if (!editing) return false;
    const text = raw.trim();
    if (!text) return false;
    if (text === editing.content) {
      setEditing(null);
      return true;
    }
    const res = await editMessage(editing.id, text);
    if (res.ok) {
      haptic.success();
      setEditing(null);
      return true;
    }
    haptic.error();
    toast.show({ message: res.error || tr('chat.editFailed'), tone: 'danger' });
    return false;
  };

  const element = (
    <>
      <Sheet visible={menuFor !== null} onClose={() => setMenuFor(null)} testID="message-menu">
        {menuFor && menuFor.role === 'user' ? <ListRow icon="create-outline" title={tr('chat.edit')} onPress={() => startEdit(menuFor)} testID="message-menu-edit" /> : null}
        {menuFor && menuFor.role === 'user' && deleteMessage ? (
          <ListRow icon="trash-outline" title={tr('common.delete')} tone="danger" onPress={() => confirmDeleteNote(menuFor)} testID="message-menu-delete" />
        ) : null}
        {menuFor && menuFor.role !== 'user' && onReply ? (
          <ListRow
            icon="chatbubble-outline"
            title={tr('chat.replyAction')}
            onPress={() => {
              setMenuFor(null);
              onReply(menuFor);
            }}
            testID="message-menu-reply"
          />
        ) : null}
      </Sheet>
      <Sheet visible={fileMenu !== null} onClose={() => setFileMenu(null)} title={fileMenu?.attachment.name} testID="file-menu">
        {hideAttachment ? (
          <ListRow
            icon="eye-off-outline"
            title={tr('chat.hideFile')}
            subtitle={tr('chat.hideFileHint')}
            onPress={() => void hideFile()}
            right={hiding ? <ActivityIndicator size="small" /> : undefined}
            testID="file-menu-hide"
          />
        ) : null}
        <ListRow
          icon="trash-outline"
          title={tr('chat.deleteFile')}
          subtitle={tr('chat.deleteFileHint')}
          tone="danger"
          onPress={() => void removeFile()}
          right={deleting ? <ActivityIndicator size="small" /> : undefined}
          testID="file-menu-delete"
        />
      </Sheet>
    </>
  );

  return {
    onEdit: (m) => {
      haptic.medium();
      setMenuFor(m);
    },
    ...(onReply
      ? {
          onAgentMenu: (m: ChatMessage) => {
            haptic.medium();
            setMenuFor(m);
          },
        }
      : {}),
    ...(deleteAttachment
      ? {
          onFileMenu: (m: ChatMessage, a: ChatAttachment) => {
            haptic.medium();
            setFileMenu({ message: m, attachment: a });
          },
        }
      : {}),
    editTarget: editing,
    saveEdit,
    cancelEdit,
    element,
  };
}
