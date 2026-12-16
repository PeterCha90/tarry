import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Avatar, IconButton, errMessage, useToast } from '../../components/ui';
import { useChat, useConversations, useCoreStatus, useProfile } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';
import { defaultAgentName } from '../../i18n';
import { Composer } from '../chat/Composer';
import { MessageList } from '../chat/MessageList';

/**
 * The agent within reach while writing: a round button at the bottom right of the 메모장 that opens a small chat.
 * It continues the newest chat (the same one the chat screen shows), and every message says which note is open, so
 * "add this to the note" needs no explaining.
 */
export function NoteChat({ noteId }: { noteId: string | null }) {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const { ensureConversation } = useConversations();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const name = profile?.agent.name ?? defaultAgentName();

  // the newest chat, asked for when the panel opens: a chat held elsewhere in the meantime is picked up
  useEffect(() => {
    if (!open) return;
    let gone = false;
    ensureConversation().then(
      (c) => {
        if (!gone) setConversationId(c.id);
      },
      (e) => {
        if (gone) return;
        setOpen(false);
        toast.show(errMessage(e), 'danger');
      },
    );
    return () => {
      gone = true;
    };
  }, [open, ensureConversation, toast]);

  // back to the button once it is shown again (a hidden one takes no focus)
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <>
      {open && <NoteChatPanel key={conversationId ?? ''} conversationId={conversationId} noteId={noteId} name={name} onConversation={setConversationId} onClose={() => setOpen(false)} />}
      <button
        ref={buttonRef}
        type="button"
        className="note-chat-fab"
        aria-label={t('notepad.chatOpen', { name })}
        title={t('notepad.chatOpen', { name })}
        aria-expanded={open}
        hidden={open}
        onClick={() => setOpen(true)}
      >
        <Avatar presetId={profile?.agent.preset_id ?? null} size={46} />
      </button>
    </>
  );
}

function NoteChatPanel({
  conversationId,
  noteId,
  name,
  onConversation,
  onClose,
}: {
  conversationId: string | null;
  noteId: string | null;
  name: string;
  onConversation: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const client = useTarryClient();
  const core = useCoreStatus();
  const chat = useChat(conversationId);
  const { createConversation } = useConversations();
  const panelRef = useRef<HTMLElement>(null);
  const [creating, setCreating] = useState(false);

  // ready to type as soon as the box is there
  useEffect(() => {
    if (conversationId) panelRef.current?.querySelector('textarea')?.focus();
  }, [conversationId]);

  const send = (input: Parameters<typeof chat.send>[0]): Promise<boolean> =>
    chat.send({ ...input, ...(noteId ? { openNoteId: noteId } : {}) }).then(
      () => true,
      (e) => {
        toast.show(t('chat.sendFailed', { error: errMessage(e) }), 'danger');
        return false;
      },
    );

  const newChat = async () => {
    if (creating) return;
    setCreating(true);
    try {
      onConversation((await createConversation()).id);
    } catch (e) {
      toast.show(errMessage(e), 'danger');
      setCreating(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // a menu, an edit or a composition inside the panel uses Esc for itself
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    onClose();
  };

  return (
    <section ref={panelRef} className="note-chat" role="dialog" aria-label={t('notepad.chatLabel')} onKeyDown={onKeyDown}>
      <header className="note-chat-head">
        <span className="note-chat-name truncate">{name}</span>
        <IconButton icon="plus" label={t('chat.newConversation')} disabled={creating || chat.messages.length === 0} onClick={() => void newChat()} />
        <IconButton icon="expand" label={t('notepad.chatExpand')} disabled={!conversationId} onClick={() => navigate(`/chat/${conversationId}`)} />
        <IconButton icon="x" label={t('notepad.chatClose')} onClick={onClose} />
      </header>
      <div className="chat-stage">
        {chat.messages.length === 0 ? (
          <div className="chat-empty">
            <p className="muted small">{t('notepad.chatHint')}</p>
          </div>
        ) : (
          <MessageList messages={chat.messages} agentName={name} onEdit={chat.editMessage} />
        )}
      </div>
      {conversationId && (
        <Composer
          draftKey={conversationId}
          offline={!core.coreOnline}
          streaming={chat.streaming}
          onCancel={() => void chat.cancel()}
          dropTarget={panelRef}
          slashCatalog={core.agentCatalog}
          onUpload={(file, onProgress, signal) => client.chat.uploadAttachment(conversationId, file, onProgress, signal)}
          onDiscard={(a) => void client.chat.discardAttachment(a)}
          onSend={(text, files, onUploadProgress, uploaded) => send({ text, engine: core.engine, attachments: files, onUploadProgress, ...(uploaded?.length ? { uploaded } : {}) })}
        />
      )}
    </section>
  );
}
