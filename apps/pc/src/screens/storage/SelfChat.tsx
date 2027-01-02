import { useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton, Spinner, errMessage, useToast } from '../../components/ui';
import { useChat, useConversations, useProfile } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';
import type { SendInput } from '../../data/ports';
import { defaultAgentName } from '../../i18n';
import { Composer } from '../chat/Composer';
import { MessageList } from '../chat/MessageList';

/** The chat with myself: notes and files, no agent. */
export function SelfChat({ onShowFiles, hidden = false }: { /** Unset until the personal folder exists. */ onShowFiles?: () => void; hidden?: boolean }) {
  const { t } = useTranslation();
  const { notes } = useConversations();
  const ref = useRef<HTMLElement>(null);
  return (
    <section ref={ref} className="self-chat" aria-label={t('storage.selfChat')} hidden={hidden}>
      <header className="self-chat-head">
        <h2 className="truncate">{t('storage.selfChat')}</h2>
        <IconButton icon="folder" size={16} label={t('storage.selfFiles')} data-focus="show-files" disabled={!onShowFiles} onClick={onShowFiles} />
      </header>
      {notes ? <SelfChatBody key={notes.id} id={notes.id} dropTarget={ref} /> : <div className="center-fill"><Spinner /></div>}
    </section>
  );
}

function SelfChatBody({ id, dropTarget }: { id: string; dropTarget: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useTarryClient();
  const { profile } = useProfile();
  const chat = useChat(id);
  // A failed send must be visible: the composer clears itself right away.
  const send = (input: SendInput): Promise<boolean> =>
    chat.send(input).then(
      () => true,
      (e) => {
        toast.show(t('chat.sendFailed', { error: errMessage(e) }), 'danger');
        return false;
      },
    );
  return (
    <>
      <div className="chat-stage">
        {chat.messages.length > 0 ? (
          <MessageList
            messages={chat.messages}
            agentName={profile?.agent.name ?? defaultAgentName()}
            onEdit={chat.editMessage}
            onDeleteNote={chat.deleteMessage}
            onDeleteFile={(messageId, a) => client.chat.deleteAttachment(messageId, a)}
            onHideFile={(messageId, a) => client.chat.hideAttachment(messageId, a)}
          />
        ) : (
          <div className="center-fill">{chat.loading ? <Spinner /> : <p className="muted">{t('storage.selfEmpty')}</p>}</div>
        )}
      </div>
      <Composer
        draftKey={id}
        placeholder={t('storage.selfPlaceholder')}
        dropTarget={dropTarget}
        onUpload={(file, onProgress, signal) => client.chat.uploadAttachment(id, file, onProgress, signal)}
        onDiscard={(a) => void client.chat.discardAttachment(a)}
        onSend={(text, files, onUploadProgress, uploaded) => send({ text, engine: null, attachments: files, onUploadProgress, ...(uploaded?.length ? { uploaded } : {}) })}
      />
    </>
  );
}
