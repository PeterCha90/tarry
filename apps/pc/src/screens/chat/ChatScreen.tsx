import { useEffect, useRef, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router';
import { FloatingAgent } from '../../components/FloatingAgent';
import { Banner, IconButton, errMessage, useToast } from '../../components/ui';
import { useChat, useConversations, useCoreStatus, useProfile } from '../../data/hooks';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { useColumnWidth } from '../../lib/useColumnWidth';
import { ResizeHandle } from '../../components/ResizeHandle';
import { Composer } from './Composer';
import { ConversationList } from './ConversationList';
import { MessageList } from './MessageList';

export const CONVS_COLLAPSED_KEY = 'tarry.pc.convsCollapsed';
export const CONVS_WIDTH_KEY = 'tarry.pc.convsWidth';
const CONVS_DEFAULT_W = 248;
const CONVS_LIMITS = { min: 200, max: 380 };

export function ChatScreen() {
  const [listCollapsed, setListCollapsed] = usePersistentFlag(CONVS_COLLAPSED_KEY, false);
  const [convsW, setConvsW] = useColumnWidth(CONVS_WIDTH_KEY, CONVS_DEFAULT_W, CONVS_LIMITS);
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const { conversations, createConversation, ensureConversation } = useConversations();
  const resolving = useRef(false);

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

  return (
    <div className="chat" data-convs={listCollapsed ? 'closed' : 'open'} style={{ '--convs-w': `${convsW}px` } as CSSProperties}>
      {known ? <ChatPane conversationId={conversationId} /> : <div className="center-fill" />}
      {listCollapsed ? (
        <IconButton
          icon="chevron-left"
          label="대화 목록 펼치기"
          aria-expanded={false}
          aria-controls="conversation-list"
          className="convs-toggle"
          onClick={() => setListCollapsed(false)}
        />
      ) : (
        <ResizeHandle
          edge="left-of-right-column"
          label="대화 목록 너비"
          value={convsW}
          fallback={CONVS_DEFAULT_W}
          min={CONVS_LIMITS.min}
          max={CONVS_LIMITS.max}
          onChange={setConvsW}
          className="col-resize-convs"
        />
      )}
      <div className="convs-wrap" id="conversation-list" hidden={listCollapsed}>
        <ConversationList activeId={known ? conversationId : undefined} onSelect={(id) => navigate(`/chat/${id}`)} onCreate={() => void newConversation()} onCollapse={() => setListCollapsed(true)} />
      </div>
    </div>
  );
}

function ChatPane({ conversationId }: { conversationId: string }) {
  const core = useCoreStatus();
  const { profile } = useProfile();
  const chat = useChat(conversationId);
  const { conversations } = useConversations();
  // 메모장 (notes-to-self): no agent, no engine, no offline queue
  const isNotes = conversations.find((c) => c.id === conversationId)?.kind === 'notes';
  const agentName = profile?.agent.name ?? '태리';
  const offline = !core.coreOnline && !isNotes;
  const toast = useToast();
  // A failed send must be visible: the composer clears itself right away.
  const send = (input: Parameters<typeof chat.send>[0]) =>
    void chat.send(input).catch((e) => toast.show(`메시지를 보내지 못했어요: ${errMessage(e)}`, 'danger'));

  return (
    <section className="chat-pane" data-resize-room aria-label={isNotes ? '메모장' : `채팅 · ${agentName}`}>
      {offline && (
        <div className="chat-banner">
          <Banner tone="warning" icon="wifi-off" title="PC가 오프라인이에요">
            {chat.queued > 0 || core.queueLength > 0
              ? `대기 중인 요청 ${Math.max(chat.queued, core.queueLength)}건은 PC가 켜지면 순서대로 처리돼요.`
              : '지금 보낸 AI 요청은 대기열에 쌓이고, PC가 켜지면 순서대로 처리돼요. 할 일, 북마크, 일정은 그대로 쓸 수 있어요.'}
          </Banner>
        </div>
      )}

      <div className="chat-stage">
        {chat.messages.length === 0 && isNotes ? (
          <div className="chat-empty">
            <p className="chat-empty-title">나에게 남기는 메모</p>
            <p className="muted">글이나 파일을 올려 두면 내 모든 기기에서 볼 수 있어요.</p>
          </div>
        ) : chat.messages.length === 0 ? (
          <div className="chat-empty">
            <p className="chat-empty-title">무엇을 도와드릴까요?</p>
            <div className="suggestions">
              {['내일 오후 3시 치과 일정 잡아줘', '금요일까지 보고서 쓰기 할 일 추가해줘', 'https://react.dev 나중에 볼래'].map((s) => (
                <button key={s} type="button" className="suggestion" onClick={() => send({ text: s, engine: core.engine })}>{s}</button>
              ))}
            </div>
          </div>
        ) : (
          <MessageList messages={chat.messages} agentName={agentName} onEdit={chat.editMessage} />
        )}
        <div className="chat-fade" aria-hidden="true" />
        {!isNotes && profile && (
          <FloatingAgent name={agentName} presetId={profile.agent.preset_id} imageUrl={profile.agent.image_url} />
        )}
      </div>

      <Composer
        offline={offline}
        streaming={chat.streaming}
        onCancel={() => void chat.cancel()}
        placeholder={isNotes ? '나에게 메모 남기기' : undefined}
        hint={isNotes ? '메모는 태리에게 전달되지 않아요' : undefined}
        onSend={(text, files) => send({ text, engine: isNotes ? null : core.engine, attachments: files })}
      />
    </section>
  );
}
