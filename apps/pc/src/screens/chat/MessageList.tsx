import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { A2uiSurfaceSlot } from '../../components/SurfaceSlot';
import { Icon } from '../../components/Icon';
import { Button, ConfirmDialog, IconButton, errMessage, useToast } from '../../components/ui';
import { OverlayScrollbar } from '../../components/OverlayScrollbar';
import type { AttachmentRef, ChatMessage, ToolCallSummary } from '../../data/ports';
import { isThumbImage, resetAttachmentCache, useAttachmentDownload, useLocalEntry } from '../../lib/attachmentLocal';
import { toolStepsView } from '../../lib/toolSteps';
import { formatBytes, formatTime } from '../../lib/format';
import { MarkdownText } from '@tarry/a2ui-react';
import { useNative } from '../../data/provider';
import { t as tr } from '../../i18n';
import { useTheme } from '../../theme/ThemeProvider';

/** The jump button shows once the newest message is further than this below the visible area. */
const JUMP_DISTANCE = 200;
/** How long a message found by search stays marked. */
const HIT_MS = 1600;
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

/**
 * Collapsed list of everything the agent did, under the final message.
 * While the agent is still working nothing is drawn here: the floating avatar's status pill says what it is doing.
 */
function WorkSteps({ calls, label, defaultOpen, id }: { calls: ToolCallSummary[]; label: string; defaultOpen: boolean; id: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const panel = `steps-${id}`;
  return (
    <div className="work-steps" data-open={open ? '' : undefined}>
      <button type="button" className="work-toggle" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)}>
        <Icon name="chevron-right" size={13} className="work-chevron" />
        <span>{label}</span>
      </button>
      {open && (
        <ul id={panel} className="work-list" aria-label={t('chat.workLog')}>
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

/** The bubble turned into a small editor: Enter saves, Shift+Enter newline, Esc cancels. */
function BubbleEditor({ initial, width, onSave, onCancel }: { initial: string; width: number; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const empty = text.trim().length === 0;
  const grow = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(grow, [text]);
  useEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const save = async () => {
    if (empty || busy) return;
    if (text.trim() === initial.trim()) return onCancel();
    setBusy(true);
    try {
      await onSave(text);
    } catch {
      setBusy(false);
    }
  };
  return (
    <div className="bubble bubble-user bubble-edit" style={{ width }}>
      <textarea
        ref={ref}
        className="bubble-edit-input"
        aria-label={t('chat.editMessage')}
        rows={1}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
        }}
      />
      <div className="bubble-edit-actions">
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>{t('common.cancel')}</Button>
        <Button size="sm" variant="primary" onClick={() => void save()} disabled={empty || busy} loading={busy}>{t('common.save')}</Button>
      </div>
    </div>
  );
}

/** Tests reset the shared thumbnail cache between runs. */
export { resetAttachmentCache };

const HOUR_MS = 3600_000;

type DeleteFile = (messageId: string, a: AttachmentRef) => Promise<void>;

/**
 * A file: click to download. Images become a thumbnail, everything else a chip.
 * Files stay on the relay for 72 h after upload, then the chip reads "만료됨", unless this PC kept its own copy.
 * With `onDelete` (메모장) a small × removes the file after a confirmation; with `onHide` a second small button
 * takes it out of the note at once and leaves it in 저장소.
 */
function AttachmentChip({ a, onDelete, onHide }: { a: AttachmentRef; onDelete?: (() => Promise<void>) | undefined; onHide?: (() => Promise<void>) | undefined }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { busy, download: fetchAndSave } = useAttachmentDownload();
  const [confirming, setConfirming] = useState(false);
  const [hiding, setHiding] = useState(false);
  const expMs = a.expiresAt ? Date.parse(a.expiresAt) : NaN;
  const relayExpired = Number.isFinite(expMs) && expMs <= Date.now();
  const generic = a.name === tr('chat.attachment');
  const imageLike = !generic && isThumbImage(a.name, a.mime);
  const { entry, loading } = useLocalEntry(a, relayExpired, imageLike || generic || relayExpired);
  const name = generic && entry ? entry.name : a.name;
  const expired = relayExpired && !entry?.local;
  const hours = Number.isFinite(expMs) ? Math.max(1, Math.ceil((expMs - Date.now()) / HOUR_MS)) : null;
  const download = async () => {
    if (busy || expired) return;
    await fetchAndSave(a);
  };
  const main = imageLike && loading ? (
    <span className="attach-thumb attach-thumb-loading" aria-hidden="true" />
  ) : entry?.url ? (
    <button
      type="button"
      className="attach-thumb"
      disabled={busy}
      aria-label={t('chat.downloadFile', { name })}
      title={t('chat.downloadFile', { name })}
      onClick={() => void download()}
    >
      <img src={entry.url} alt={name} />
    </button>
  ) : (
    <button
      type="button"
      className={`attach-chip attach-chip-btn${expired ? ' is-expired' : ''}`}
      disabled={expired || busy}
      aria-label={t('chat.downloadFile', { name })}
      title={expired ? t('chat.fileExpired') : hours !== null && !entry?.local ? t('chat.fileAvailable', { hours }) : undefined}
      onClick={() => void download()}
    >
      <Icon name="paperclip" size={13} /> {name}{' '}
      <span className="muted">{expired ? t('chat.fileExpired') : formatBytes(a.size)}</span>
    </button>
  );
  if (!onDelete) return main;
  return (
    <span className="attach-item">
      {main}
      {onHide && (
        <IconButton
          icon="eyeOff"
          size={11}
          className="attach-del attach-hide"
          label={t('chat.hideFile', { name })}
          disabled={hiding}
          onClick={() => {
            setHiding(true);
            void onHide()
              .then(() => toast.show(t('chat.fileHidden', { name })))
              .catch((e: unknown) => {
                setHiding(false);
                toast.show(e instanceof Error && e.message ? e.message : t('chat.hideFailed'), 'danger');
              });
          }}
        />
      )}
      <IconButton icon="x" size={11} className="attach-del" label={t('chat.deleteFile', { name })} onClick={() => setConfirming(true)} />
      <ConfirmDialog
        open={confirming}
        title={t('chat.deleteFileTitle')}
        message={t('chat.deleteFileBody', { name })}
        confirmLabel={t('common.delete')}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          await onDelete();
          toast.show(t('chat.fileDeleted', { name }));
        }}
      />
    </span>
  );
}

/** What a comment quotes: the original's label and a short plain-text excerpt (null excerpt = not loaded here). */
type Quote = { label: string; text: string | null };

const QUOTE_CHARS = 160;

/** Compact quote of the bubble a user message comments on; a button that jumps to it when it is in the list. */
function ReplyQuote({ quote, onJump }: { quote: Quote; onJump: (() => void) | undefined }) {
  const { t } = useTranslation();
  const body = (
    <>
      <span className="reply-quote-label">{quote.label}</span>
      {quote.text !== null && <span className="reply-quote-text">{quote.text}</span>}
    </>
  );
  if (!onJump) return <div className="reply-quote">{body}</div>;
  return (
    <button type="button" className="reply-quote reply-quote-btn" aria-label={t('chat.replyJump')} onClick={onJump}>
      {body}
    </button>
  );
}

/** How long the check stays after a copy. */
const COPIED_MS = 1500;

/** Copies an answer's text (the Markdown as the agent wrote it); it sits on the bubble's own top line, at the right. */
function CopyAnswerButton({ text, disabled }: { text: string; disabled?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast.show(t('chat.copyFailed'), 'danger');
    }
  };
  return (
    <IconButton
      icon={copied ? 'check' : 'copy'}
      size={14}
      className={`bubble-copy-btn${copied ? ' is-copied' : ''}`}
      label={copied ? t('chat.copied') : t('chat.copyAnswer')}
      disabled={disabled}
      onClick={() => void copy()}
    />
  );
}

const Bubble = memo(function Bubble({ m, agentName, quote, hit, onJump, onEdit, onDeleteFile, onHideFile }: { m: ChatMessage; agentName: string; quote?: Quote | null; hit?: boolean; onJump?: ((id: string) => void) | undefined; onEdit?: (id: string, text: string) => Promise<void>; onDeleteFile?: DeleteFile | undefined; onHideFile?: DeleteFile | undefined }) {
  const { t, i18n } = useTranslation();
  const isUser = m.role === 'user';
  const streaming = m.status === 'streaming';
  const native = useNative();
  const { theme } = useTheme();
  const steps = isUser ? null : toolStepsView(m);
  const [editing, setEditing] = useState(false);
  const [editWidth, setEditWidth] = useState(280);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const canEdit = isUser && !!onEdit && !!m.content && !m.delivery?.startsWith('fail') && m.status !== 'error';
  useEffect(() => {
    if (wasEditing.current && !editing) pencilRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  // a user's files sit above their words (a picture with its caption); the agent's come after its answer
  const files = m.attachments.length > 0 && (
    <ul className="attach-list">
      {m.attachments.map((a) => (
        <li key={a.id}><AttachmentChip a={a} onDelete={onDeleteFile && isUser ? () => onDeleteFile(m.id, a) : undefined} onHide={onHideFile && isUser ? () => onHideFile(m.id, a) : undefined} /></li>
      ))}
    </ul>
  );
  return (
    <div className={`msg ${isUser ? 'msg-user' : 'msg-agent'}${hit ? ' msg-hit' : ''}`} data-status={m.status}>
      <div className="msg-col">
        {!isUser && (
          <div className="msg-meta">
            <strong>{agentName}</strong>
          </div>
        )}
        {isUser && files}
        {isUser && quote && <ReplyQuote quote={quote} onJump={onJump && m.replyToId ? () => onJump(m.replyToId!) : undefined} />}
        {editing && canEdit ? (
          <BubbleEditor
            initial={m.content}
            width={editWidth}
            onCancel={() => setEditing(false)}
            onSave={async (txt) => {
              await onEdit!(m.id, txt);
              setEditing(false);
            }}
          />
        ) : (m.content || streaming || (isUser && m.attachments.length === 0)) && (
          <div className={isUser ? 'bubble-row' : undefined}>
          {canEdit && (
            <IconButton
              ref={pencilRef}
              icon="edit"
              size={14}
              label={t('chat.editMessage')}
              className="bubble-edit-btn"
              onClick={() => {
                setEditWidth(Math.max(260, bubbleRef.current?.offsetWidth ?? 0));
                setEditing(true);
              }}
            />
          )}
          <div ref={bubbleRef} className={`bubble ${isUser ? 'bubble-user' : 'bubble-agent'}${streaming ? ' bubble-streaming' : ''}`}>
            {/* the line is there while the answer is still being written (button off), so nothing jumps when it ends */}
            {!isUser && m.content.trim() && (
              <div className="bubble-actions">
                <CopyAnswerButton text={m.content} disabled={streaming} />
              </div>
            )}
            {m.content
              ? isUser
                ? m.content
                : <MarkdownText content={m.content} theme={theme} language={i18n.language === 'en' ? 'en' : 'ko'} onOpenUrl={(url) => void native.openExternal(url)} />
              : streaming
                ? <span className="typing" aria-label={t('chat.typing')}><i /><i /><i /></span>
                : null}
            {streaming && m.content && <span className="caret" aria-hidden="true" />}
          </div>
          </div>
        )}
        {steps?.mode === 'accordion' && <WorkSteps calls={m.toolCalls} label={steps.label} defaultOpen={steps.defaultOpen} id={m.id} />}
        {!isUser && files}
        {m.surface_ids.map((sid) => (
          <A2uiSurfaceSlot key={sid} surfaceId={sid} messageId={m.id} store={m.surfaces ?? null} conversationId={m.conversation_id} />
        ))}
        {m.status === 'error' && <p className="field-error">{m.error || t('chat.responseFailed')}</p>}
        {isUser && m.delivery === 'failed' && <p className="field-error">{t('chat.deliveryFailed')}{m.error ? `: ${m.error}` : ''}</p>}
        <span className="msg-time muted">
          {formatTime(new Date(m.created_at))}
          {isUser && m.edited_at && <span className="msg-edited"> · {t('chat.edited')}</span>}
        </span>
      </div>
    </div>
  );
});

export function MessageList({ messages, agentName, target = null, onTargetHandled, onEdit, onDeleteFile, onHideFile }: { messages: ChatMessage[]; agentName: string; target?: string | null; onTargetHandled?: () => void; onEdit?: (id: string, text: string) => Promise<void>; onDeleteFile?: DeleteFile; onHideFile?: DeleteFile }) {
  const { t } = useTranslation();
  const toast = useToast();
  const edit = useCallback(
    async (id: string, text: string) => {
      try {
        await onEdit?.(id, text);
      } catch (e) {
        toast.show(errMessage(e, t('chat.editFailed')), 'danger');
        throw e;
      }
    },
    [onEdit, toast, t],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const indexById = useMemo(() => new Map(messages.map((x, i) => [x.id, i])), [messages]);
  // the original is looked up in the messages already loaded; an older page that is not loaded gives the neutral label
  const quoteOf = (m: ChatMessage): Quote | null => {
    if (m.role !== 'user' || !m.replyToId) return null;
    const orig = messages[indexById.get(m.replyToId) ?? -1];
    if (!orig) return { label: t('chat.replyOriginal'), text: null };
    const plain = orig.content.replace(/\s+/g, ' ').trim();
    return { label: orig.role === 'agent' ? agentName : orig.role === 'user' ? t('chat.replyMe') : t('chat.replyOriginal'), text: plain.length > QUOTE_CHARS ? `${plain.slice(0, QUOTE_CHARS)}…` : plain };
  };
  const stick = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const virt = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 84,
    overscan: 8,
    getItemKey: (i) => messages[i]?.id ?? i,
    observeElementRect: observeRect,
  });

  const jumpTo = useCallback((id: string) => {
    const i = indexById.get(id);
    if (i === undefined) return;
    stick.current = false;
    virt.scrollToIndex(i, { align: 'center' });
  }, [indexById, virt]);

  // A search result asked for this message: bring it to the middle, mark it for a moment, then forget the request.
  const [hitId, setHitId] = useState<string | null>(null);
  useEffect(() => {
    if (!target || !indexById.has(target)) return;
    jumpTo(target);
    setHitId(target);
    onTargetHandled?.();
  }, [target, indexById, jumpTo, onTargetHandled]);
  useEffect(() => {
    if (!hitId) return;
    const timer = setTimeout(() => setHitId(null), HIT_MS);
    return () => clearTimeout(timer);
  }, [hitId]);

  const last = messages[messages.length - 1];
  const tick = `${messages.length}:${last?.content.length ?? 0}:${last?.toolCalls.length ?? 0}`;

  useLayoutEffect(() => {
    if (stick.current && messages.length) virt.scrollToIndex(messages.length - 1, { align: 'end' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const measureJump = useCallback(() => {
    const el = scrollRef.current;
    if (el) setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_DISTANCE);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      measureJump();
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [measureJump]);

  // new content can push the bottom away without any scroll event
  useLayoutEffect(measureJump, [tick, measureJump]);

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    // re-arm the auto-scroll: streaming replies keep following from here
    stick.current = true;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  return (
    <>
      <div ref={scrollRef} className="messages" role="log" aria-live="polite" aria-label={t('chat.messages')}>
        <div style={{ height: virt.getTotalSize(), position: 'relative', width: '100%' }}>
          {virt.getVirtualItems().map((v) => {
            const m = messages[v.index];
            if (!m) return null;
            return (
              <div key={v.key} data-index={v.index} ref={virt.measureElement} className="msg-row" style={{ transform: `translateY(${v.start}px)` }}>
                <Bubble m={m} agentName={agentName} quote={quoteOf(m)} hit={m.id === hitId} onJump={m.replyToId && indexById.has(m.replyToId) ? jumpTo : undefined} onEdit={onEdit ? edit : undefined} onDeleteFile={onDeleteFile} onHideFile={onHideFile} />
              </div>
            );
          })}
        </div>
      </div>
      <OverlayScrollbar scrollRef={scrollRef} />
      <button
        type="button"
        className="jump-latest"
        data-visible={showJump || undefined}
        aria-label={t('chat.jumpToLatest')}
        aria-hidden={showJump ? undefined : true}
        disabled={!showJump}
        onClick={jumpToLatest}
      >
        <Icon name="chevron-down" size={18} />
      </button>
    </>
  );
}
