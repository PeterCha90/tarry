import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { A2uiSurfaceSlot } from '../../components/SurfaceSlot';
import { Icon } from '../../components/Icon';
import type { ChatMessage, ToolCallSummary } from '../../data/ports';
import { ENGINE_LABEL } from '../../lib/engines';
import { toolStepsView } from '../../lib/toolSteps';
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

function stepIcon(c: ToolCallSummary) {
  if (c.status === 'running') return <span className="spinner" style={{ width: 11, height: 11 }} />;
  return <Icon name={c.status === 'error' ? 'alert' : 'wrench'} size={12} />;
}

/** One quiet line while the agent works and has not started answering. */
function WorkingLine({ latest }: { latest: string | null }) {
  return (
    <p className="work-live" role="status">
      <span className="spinner" style={{ width: 11, height: 11 }} aria-hidden="true" />
      <span className="work-live-text">작업 중이에요{latest ? ` · ${latest}` : ''}</span>
    </p>
  );
}

/** Collapsed list of everything the agent did, under the final message. */
function WorkSteps({ calls, label, defaultOpen, id }: { calls: ToolCallSummary[]; label: string; defaultOpen: boolean; id: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const panel = `steps-${id}`;
  return (
    <div className="work-steps" data-open={open ? '' : undefined}>
      <button type="button" className="work-toggle" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)}>
        <Icon name="chevron-right" size={13} className="work-chevron" />
        <span>{label}</span>
      </button>
      {open && (
        <ul id={panel} className="work-list" aria-label="작업 내역">
          {calls.map((c) => (
            <li key={c.id} className={`work-step work-${c.status}`} title={c.summary}>
              {stepIcon(c)}
              <span className="work-step-text">{c.summary}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const Bubble = memo(function Bubble({ m, agentName }: { m: ChatMessage; agentName: string }) {
  const isUser = m.role === 'user';
  const streaming = m.status === 'streaming';
  const native = useNative();
  const { theme } = useTheme();
  const steps = isUser ? null : toolStepsView(m);
  return (
    <div className={`msg ${isUser ? 'msg-user' : 'msg-agent'}`} data-status={m.status}>
      <div className="msg-col">
        {!isUser && (
          <div className="msg-meta">
            <strong>{agentName}</strong>
            {m.engine && <span className="muted">{ENGINE_LABEL[m.engine as Engine] ?? m.engine}</span>}
          </div>
        )}
        {steps?.mode === 'live' && <WorkingLine latest={steps.latest} />}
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
        {steps?.mode === 'accordion' && <WorkSteps calls={m.toolCalls} label={steps.label} defaultOpen={steps.defaultOpen} id={m.id} />}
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

export function MessageList({ messages, agentName }: { messages: ChatMessage[]; agentName: string }) {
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
              <Bubble m={m} agentName={agentName} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
