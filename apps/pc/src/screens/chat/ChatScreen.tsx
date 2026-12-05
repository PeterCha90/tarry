import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { Engine } from '@tarry/shared';
import { Banner, Select } from '../../components/ui';
import { useChat, useConversations, useCoreStatus, useProfile } from '../../data/hooks';
import { ENGINE_LABEL } from '../../lib/engines';
import { Composer } from './Composer';
import { ConversationList } from './ConversationList';
import { MessageList } from './MessageList';

export function ChatScreen() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const { conversations, createConversation } = useConversations();
  const creating = useRef(false);

  // Resolve which conversation is open (or create the first one).
  const known = conversationId && conversations.some((c) => c.id === conversationId);
  useEffect(() => {
    if (known) return;
    const first = conversations[0];
    if (first) {
      navigate(`/chat/${first.id}`, { replace: true });
    } else if (!creating.current) {
      creating.current = true;
      void createConversation().then((c) => {
        creating.current = false;
        navigate(`/chat/${c.id}`, { replace: true });
      });
    }
  }, [known, conversations, createConversation, navigate]);

  const newConversation = async () => {
    const c = await createConversation();
    navigate(`/chat/${c.id}`);
  };

  return (
    <div className="chat">
      <ConversationList activeId={known ? conversationId : undefined} onSelect={(id) => navigate(`/chat/${id}`)} onCreate={() => void newConversation()} />
      {known ? <ChatPane conversationId={conversationId} /> : <div className="center-fill" />}
    </div>
  );
}

function ChatPane({ conversationId }: { conversationId: string }) {
  const core = useCoreStatus();
  const { profile } = useProfile();
  const chat = useChat(conversationId);
  const agentName = profile?.agent.name ?? '태리';
  const offline = !core.coreOnline;

  return (
    <section className="chat-pane" aria-label="채팅">
      <header className="chat-head">
        <div className="grow">
          <h2>{agentName}</h2>
          <p className="muted small">{core.registered ? (core.coreOnline ? `${core.coreDeviceName ?? 'Core'}에서 일하고 있어요` : '지금은 쉬고 있어요') : 'Core가 필요해요'}</p>
        </div>
        <label className="engine-picker">
          <span className="muted small">엔진</span>
          <Select
            aria-label="엔진 선택"
            value={core.engine ?? ''}
            disabled={core.availableEngines.length === 0}
            onChange={(e) => void core.selectEngine(e.target.value as Engine)}
          >
            {core.availableEngines.length === 0 && <option value="">설치된 엔진 없음</option>}
            {core.availableEngines.map((e) => <option key={e} value={e}>{ENGINE_LABEL[e]}</option>)}
          </Select>
        </label>
      </header>

      {offline && (
        <div className="chat-banner">
          <Banner tone="warning" icon="wifi-off" title="PC가 오프라인이에요">
            {chat.queued > 0 || core.queueLength > 0
              ? `대기 중인 요청 ${Math.max(chat.queued, core.queueLength)}건은 PC가 켜지면 순서대로 처리돼요.`
              : '지금 보낸 AI 요청은 대기열에 쌓이고, PC가 켜지면 순서대로 처리돼요. 할 일, 북마크, 일정은 그대로 쓸 수 있어요.'}
          </Banner>
        </div>
      )}

      {chat.messages.length === 0 ? (
        <div className="chat-empty">
          <p className="chat-empty-title">무엇을 도와드릴까요?</p>
          <div className="suggestions">
            {['내일 오후 3시 치과 일정 잡아줘', '금요일까지 보고서 쓰기 할 일 추가해줘', 'https://react.dev 나중에 볼래'].map((s) => (
              <button key={s} type="button" className="suggestion" onClick={() => void chat.send({ text: s, engine: core.engine })}>{s}</button>
            ))}
          </div>
        </div>
      ) : (
        <MessageList messages={chat.messages} agentName={agentName} presetId={profile?.agent.preset_id} imageUrl={profile?.agent.image_url} />
      )}

      <Composer
        offline={offline}
        streaming={chat.streaming}
        onCancel={() => void chat.cancel()}
        onSend={(text, files) => void chat.send({ text, engine: core.engine, attachments: files })}
      />
    </section>
  );
}
