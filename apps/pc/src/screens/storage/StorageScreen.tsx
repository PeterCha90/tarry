import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui';
import { useChat, useConversations } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';
import { StorageView } from './StorageView';

export function StorageScreen() {
  const { t } = useTranslation();
  const pageRef = useRef<HTMLDivElement>(null);
  const client = useTarryClient();
  // files attached to old memos live on the notes conversation's messages: they stay listed here
  const { notes } = useConversations();
  const chat = useChat(notes?.id ?? null);
  return (
    <div className="page" ref={pageRef}>
      <PageHeader title={t('nav.storage')} />
      <StorageView messages={chat.messages} dropTarget={pageRef} onDeleteMemoFile={(id, a) => client.chat.deleteAttachment(id, a)} onTakeOffMemo={(id, a) => client.chat.hideAttachment(id, a)} />
    </div>
  );
}
