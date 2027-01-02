import { useRef } from 'react';
import { useChat, useConversations } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';
import { StorageView } from './StorageView';

export function StorageBoard() {
  const dropRef = useRef<HTMLDivElement>(null);
  const client = useTarryClient();
  // files attached to old memos live on the notes conversation's messages: they stay listed here
  const { notes } = useConversations();
  const chat = useChat(notes?.id ?? null);
  return (
    <div className="storage" ref={dropRef}>
      <StorageView messages={chat.messages} dropTarget={dropRef} onDeleteMemoFile={(id, a) => client.chat.deleteAttachment(id, a)} onTakeOffMemo={(id, a) => client.chat.hideAttachment(id, a)} />
    </div>
  );
}
