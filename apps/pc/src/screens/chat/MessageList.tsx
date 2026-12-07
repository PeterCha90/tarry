import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { A2uiSurfaceSlot } from '../../components/SurfaceSlot';
import { Icon } from '../../components/Icon';
import { Avatar } from '../../components/ui';
import type { ChatMessage, ToolCallSummary } from '../../data/ports';
import { ENGINE_LABEL } from '../../lib/engines';
import { formatBytes, formatTime } from '../../lib/format';
import type { Engine } from '@tarry/shared';
import { MarkdownText } from '@tarry/a2ui-react';
import { useNative } from '../../data/provider';
import { useTheme } from '../../theme/ThemeProvider';

const FALLBACK_HEIGHT = 640;
const FALLBACK_WIDTH = 760;

/** jsdom and hidden panes report 0x0; fall back so rows still render. */
function observeRect(instance: Virtualizer<HTMLDivElement, Element>, cb: (r: { width: number; height: number }) => void) {
  const el = instance.scrollElement as HTMLElement | null;
  if (!el) return;
  const read = () => cb({ width: el.offsetWidth || FALLBACK_WIDTH, height: el.offsetHeight || FALLBACK_HEIGHT });
  read();
  if (typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(read);
  ro.observe(el);
  return () => ro.disconnect();
}

function ToolCalls({ calls }: { calls: ToolCallSummary[] }) {
  if (!calls.length) return null;
  return (
    <ul className="tool-calls" aria-label="도구 실행">
      {calls.map((c) => (
        <li key={c.id} className={`tool-call tool-${c.status}`}>
          {c.status === 'running' ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Icon name={c.status === 'error' ? 'alert' : 'wrench'} size={13} />}
          <span>{c.summary}</span>
        </li>
      ))}
    </ul>
  );
}

const Bubble = memo(function Bubble({ m, agentName, presetId, imageUrl }: { m: ChatMessage; agentName: string; presetId?: string | null; imageUrl?: string | null }) {
  const isUser = m.role === 'user';
  const streaming = m.status === 'streaming';
  const native = useNative();
  const { theme } = useTheme();
  return (
    <div className={`msg ${isUser ? 'msg-user' : 'msg-agent'}`} data-status={m.status}>
      {!isUser && <Avatar presetId={presetId} imageUrl={imageUrl} size={32} />}
      <div className="msg-col">
        {!isUser && (
          <div className="msg-meta">
            <strong>{agentName}</strong>
            {m.engine && <span className="muted">{ENGINE_LABEL[m.engine as Engine] ?? m.engine}</span>}
          </div>
        )}
        {!isUser && <ToolCalls calls={m.toolCalls} />}
        {(m.content || streaming || isUser) && (
          <div className={`bubble ${isUser ? 'bubble-user' : 'bubble-agent'}${streaming ? ' bubble-streaming' : ''}`}>
            {m.content
              ? isUser
                ? m.content
                : <MarkdownText content={m.content} theme={theme} onOpenUrl={(url) => void native.openExternal(url)} />
              : streaming
                ? <span className="typing" aria-label="입력 중"><i /><i /><i /></span>
                : null}
            {streaming && m.content && <span className="caret" aria-hidden="true" />}
          </div>
        )}
        {m.attachments.length > 0 && (
          <ul className="attach-list">
            {m.attachments.map((a) => (
              <li key={a.id} className="attach-chip"><Icon name="paperclip" size={13} /> {a.name} <span className="muted">{formatBytes(a.size)}</span></li>
            ))}
          </ul>
        )}
        {m.surface_ids.map((sid) => (
          <A2uiSurfaceSlot key={sid} surfaceId={sid} messageId={m.id} store={m.surfaces ?? null} conversationId={m.conversation_id} />
        ))}
        {m.status === 'error' && <p className="field-error">{m.error || '응답을 가져오지 못했어요. 다시 시도해 주세요.'}</p>}
        {isUser && m.delivery === 'failed' && <p className="field-error">전달하지 못했어요{m.error ? `: ${m.error}` : ''}</p>}
        <span className="msg-time muted">{formatTime(new Date(m.created_at))}</span>
      </div>
    </div>
  );
});

export function MessageList({ messages, agentName, presetId, imageUrl }: { messages: ChatMessage[]; agentName: string; presetId?: string | null; imageUrl?: string | null }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const virt = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 84,
    overscan: 8,
    getItemKey: (i) => messages[i]?.id ?? i,
    observeElementRect: observeRect,
  });

  const last = messages[messages.length - 1];
  const tick = `${messages.length}:${last?.content.length ?? 0}:${last?.toolCalls.length ?? 0}`;

  useLayoutEffect(() => {
    if (stick.current && messages.length) virt.scrollToIndex(messages.length - 1, { align: 'end' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div ref={scrollRef} className="messages" role="log" aria-live="polite" aria-label="대화 내용">
      <div style={{ height: virt.getTotalSize(), position: 'relative', width: '100%' }}>
        {virt.getVirtualItems().map((v) => {
          const m = messages[v.index];
          if (!m) return null;
          return (
            <div key={v.key} data-index={v.index} ref={virt.measureElement} className="msg-row" style={{ transform: `translateY(${v.start}px)` }}>
              <Bubble m={m} agentName={agentName} presetId={presetId} imageUrl={imageUrl} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
