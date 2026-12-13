import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { FloatingAgent } from '../../components/FloatingAgent';
import { Banner, IconButton, errMessage, useToast } from '../../components/ui';
import { useChat, useConversations, useCoreStatus, useProfile } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';
import { defaultAgentName } from '../../i18n';
import { describeActivity } from '../../lib/agentActivity';
import { useSteadyActivity } from '../../lib/useSteadyActivity';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { usePersistentString } from '../../lib/usePersistentString';
import { useColumnWidth } from '../../lib/useColumnWidth';
import { ResizeHandle } from '../../components/ResizeHandle';
import { Composer } from './Composer';
import type { SearchHit } from '../../data/ports';
import { ConversationList } from './ConversationList';
import { MessageList } from './MessageList';
import { clearSearchTarget, setSearchTarget, useSearchTarget } from './searchTarget';
import { NOTES_TABS, NOTES_TAB_KEY, NotesTabs, type NotesTab, notesPanelId, notesTabId } from './NotesTabs';
import { NotepadView } from '../notepad/NotepadView';
import { StorageView } from '../storage/StorageView';

export const CONVS_COLLAPSED_KEY = 'tarry.pc.convsCollapsed';
export const CONVS_WIDTH_KEY = 'tarry.pc.convsWidth';
const CONVS_DEFAULT_W = 248;
const CONVS_LIMITS = { min: 200, max: 380 };

export function ChatScreen() {
  const { t } = useTranslation();
  const [listCollapsed, setListCollapsed] = usePersistentFlag(CONVS_COLLAPSED_KEY, false);
  const [convsW, setConvsW] = useColumnWidth(CONVS_WIDTH_KEY, CONVS_DEFAULT_W, CONVS_LIMITS);
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const { conversations, createConversation, ensureConversation } = useConversations();
  const resolving = useRef(false);
  const client = useTarryClient();

  // Resolve which conversation is open. The list store is still empty right after login, so ask
  // the server (ensureConversation) instead of creating a new conversation every time.
  const known = conversationId && conversations.some((c) => c.id === conversationId);
  useEffect(() => {
    if (known || resolving.current) return;
    resolving.current = true;
    void ensureConversation(conversationId)
      .then((c) => {
        if (c.id !== conversationId) navigate(`/chat/${c.id}`, { replace: true });
      })
      .catch(() => undefined)
      .finally(() => {
        resolving.current = false;
      });
  }, [known, conversationId, ensureConversation, navigate]);

  const newConversation = async () => {
    const c = await createConversation();
    navigate(`/chat/${c.id}`);
  };

  // A search result: load back to that message if needed, leave it as the target, then open its conversation.
  const openHit = async (hit: SearchHit) => {
    await client.chat.revealMessage(hit.conversationId, hit.createdAt).catch(() => undefined);
    setSearchTarget(hit.conversationId, hit.messageId);
    if (hit.conversationId !== conversationId) navigate(`/chat/${hit.conversationId}`);
  };

  return (
    <div className="chat" data-convs={listCollapsed ? 'closed' : 'open'} style={{ '--convs-w': `${convsW}px` } as CSSProperties}>
      {known ? <ChatPane conversationId={conversationId} /> : <div className="center-fill" />}
      {listCollapsed ? (
        <IconButton
          icon="chevron-left"
          label={t('chat.expandList')}
          aria-expanded={false}
          aria-controls="conversation-list"
          className="convs-toggle"
          onClick={() => setListCollapsed(false)}
        />
      ) : (
        <ResizeHandle
          edge="left-of-right-column"
          label={t('chat.listWidth')}
          value={convsW}
          fallback={CONVS_DEFAULT_W}
          min={CONVS_LIMITS.min}
          max={CONVS_LIMITS.max}
          onChange={setConvsW}
          className="col-resize-convs"
        />
      )}
      <div className="convs-wrap" id="conversation-list" hidden={listCollapsed}>
        <ConversationList activeId={known ? conversationId : undefined} onSelect={(id) => navigate(`/chat/${id}`)} onCreate={() => void newConversation()} onCollapse={() => setListCollapsed(true)} onOpenHit={(hit) => void openHit(hit)} />
      </div>
    </div>
  );
}

function ChatPane({ conversationId }: { conversationId: string }) {
  const { t, i18n } = useTranslation();
  const core = useCoreStatus();
  const { profile } = useProfile();
  const chat = useChat(conversationId);
  const client = useTarryClient();
  const { conversations } = useConversations();
  // 보관소 (notes-to-self): no agent, no engine, no offline queue
  const isNotes = conversations.find((c) => c.id === conversationId)?.kind === 'notes';
  const agentName = profile?.agent.name ?? defaultAgentName();
  const offline = !core.coreOnline && !isNotes;
  // what the avatar is doing (prop, gaze, status pill); the notes pad has no agent, so nothing
  const doing = useMemo(() => (isNotes ? null : describeActivity(chat.messages)), [isNotes, chat.messages, i18n.language]);
  const activity = useSteadyActivity(doing);
  const toast = useToast();
  // A failed send must be visible: the composer clears itself right away.
  const send = (input: Parameters<typeof chat.send>[0]): Promise<boolean> =>
    chat.send(input).then(
      () => true,
      (e) => {
        toast.show(t('chat.sendFailed', { error: errMessage(e) }), 'danger');
        return false;
      },
    );
  const paneRef = useRef<HTMLElement>(null);
  // remembered per device; only the notes conversation has tabs. An old stored 'memo' is not allowed any more, so it falls back to the notepad.
  const [notesTab, setNotesTab] = usePersistentString<NotesTab>(NOTES_TAB_KEY, 'notepad', NOTES_TABS);
  const showStorage = isNotes && notesTab === 'storage';
  const showNotepad = isNotes && notesTab === 'notepad';
  const searchTarget = useSearchTarget(conversationId);

  const chatBody = (
    <>
      <div className="chat-stage">
        {chat.messages.length === 0 ? (
          <div className="chat-empty">
            <p className="chat-empty-title">{t('chat.emptyTitle')}</p>
            <div className="suggestions">
              {[t('chat.suggest1'), t('chat.suggest2'), t('chat.suggest3')].map((s) => (
                <button key={s} type="button" className="suggestion" onClick={() => void send({ text: s, engine: core.engine })}>{s}</button>
              ))}
            </div>
          </div>
        ) : (
          <MessageList messages={chat.messages} agentName={agentName} target={searchTarget?.messageId ?? null} onTargetHandled={clearSearchTarget} onEdit={chat.editMessage} />
        )}
        <div className="chat-fade" aria-hidden="true" />
        {profile && <FloatingAgent name={agentName} presetId={profile.agent.preset_id} activity={activity} />}
      </div>

      <Composer
        key={conversationId}
        draftKey={conversationId}
        offline={offline}
        streaming={chat.streaming}
        onCancel={() => void chat.cancel()}
        dropTarget={paneRef}
        slashCatalog={core.agentCatalog}
        onUpload={conversationId ? (file, onProgress, signal) => client.chat.uploadAttachment(conversationId, file, onProgress, signal) : undefined}
        onDiscard={(a) => void client.chat.discardAttachment(a)}
        onSend={(text, files, onUploadProgress, uploaded) => send({ text, engine: core.engine, attachments: files, onUploadProgress, ...(uploaded?.length ? { uploaded } : {}) })}
      />
    </>
  );

  return (
    <section ref={paneRef} className="chat-pane" data-notes={isNotes || undefined} data-resize-room aria-label={isNotes ? t('chat.notes') : t('chat.paneLabel', { name: agentName })}>
      {offline && (
        <div className="chat-banner">
          <Banner tone="warning" icon="wifi-off" title={t('chat.offlineTitle')}>
            {chat.queued > 0 || core.queueLength > 0
              ? t('chat.offlineQueued', { count: Math.max(chat.queued, core.queueLength) })
              : t('chat.offlineBody')}
          </Banner>
        </div>
      )}

      {isNotes ? (
        <>
          <NotesTabs value={notesTab} onChange={setNotesTab} />
          {showStorage && (
            // The storage tab still lists files from old memos, so the notes messages stay loaded for it.
            <div className="notes-panel" role="tabpanel" id={notesPanelId('storage')} aria-labelledby={notesTabId('storage')}>
              <StorageView messages={chat.messages} dropTarget={paneRef} onDeleteMemoFile={(id, a) => client.chat.deleteAttachment(id, a)} />
            </div>
          )}
          {showNotepad && (
            <div className="notes-panel" role="tabpanel" id={notesPanelId('notepad')} aria-labelledby={notesTabId('notepad')}>
              <NotepadView />
            </div>
          )}
        </>
      ) : (
        chatBody
      )}
    </section>
  );
}
