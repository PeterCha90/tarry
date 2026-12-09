import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { A2uiSurfaceSlot } from '../../components/SurfaceSlot';
import { Icon } from '../../components/Icon';
import { Button, ConfirmDialog, IconButton, errMessage, useToast } from '../../components/ui';
import { OverlayScrollbar } from '../../components/OverlayScrollbar';
import type { AttachmentRef, ChatMessage, TarryClient, ToolCallSummary } from '../../data/ports';
import { toolStepsView } from '../../lib/toolSteps';
import { formatBytes, formatTime } from '../../lib/format';
import { MarkdownText } from '@tarry/a2ui-react';
import { useNative, useTarryClient } from '../../data/provider';
import type { NativeApi } from '../../native/bridge';
import { t as tr } from '../../i18n';
import { useTheme } from '../../theme/ThemeProvider';

/** The jump button shows once the newest message is further than this below the visible area. */
const JUMP_DISTANCE = 200;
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

const HOUR_MS = 3600_000;

type DeleteFile = (messageId: string, a: AttachmentRef) => Promise<void>;

const THUMB_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);
const THUMB_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MIME_BY_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Only formats a webview `<img>` renders (no heic): everything else stays a chip. */
function isThumbImage(name: string, mime: string | null | undefined): boolean {
  return THUMB_EXT.test(name) || (!!mime && THUMB_MIME.has(mime.toLowerCase()));
}

/** What this PC knows about a transfer: the name of the copy it kept and, for images, an object URL of the bytes. */
interface LocalEntry {
  name: string;
  local: boolean;
  url: string | null;
  refs: number;
}

const MAX_ENTRIES = 40;
/** Settled lookups by transfer id. Misses are never kept: a copy can still arrive (a send or a sweep in flight). */
const entries = new Map<string, LocalEntry>();
const pending = new Map<string, Promise<LocalEntry | null>>();

/** Drops the oldest entries nobody shows right now, revoking their object URLs. */
function trimEntries() {
  for (const [id, e] of entries) {
    if (entries.size <= MAX_ENTRIES) return;
    if (e.refs > 0) continue;
    if (e.url) URL.revokeObjectURL(e.url);
    entries.delete(id);
  }
}

/** Test seam: forget everything (the module outlives a single render). */
export function resetAttachmentCache() {
  for (const e of entries.values()) if (e.url) URL.revokeObjectURL(e.url);
  entries.clear();
  pending.clear();
}

function objectUrl(bytes: Uint8Array, name: string, mime: string | null | undefined): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME_BY_EXT[ext] ?? mime ?? 'application/octet-stream' }));
}

/**
 * Looks a transfer up on this PC (the copy the app kept), then, for an image that is not expired, on the relay.
 * Settled hits are shared by every row showing the same transfer.
 */
function lookup(a: AttachmentRef, expired: boolean, native: NativeApi, client: TarryClient, generic: string): Promise<LocalEntry | null> {
  const hit = entries.get(a.id);
  if (hit) return Promise.resolve(hit);
  const inFlight = pending.get(a.id);
  if (inFlight) return inFlight;
  const p = (async () => {
    const local = await native.readAttachment(a.id).catch(() => null);
    if (local) {
      const url = isThumbImage(local.name, a.mime) ? objectUrl(local.bytes, local.name, a.mime) : null;
      return { name: local.name, local: true, url, refs: 0 };
    }
    if (a.name !== generic && isThumbImage(a.name, a.mime) && !expired) {
      const f = await client.chat.fetchAttachment(a).catch(() => null);
      if (f) return { name: f.name, local: false, url: objectUrl(f.bytes, f.name, a.mime), refs: 0 };
    }
    return null;
  })()
    .then((e) => {
      if (e) entries.set(a.id, e);
      return e;
    })
    .finally(() => pending.delete(a.id));
  pending.set(a.id, p);
  return p;
}

/** The local facts for one attachment, or null while loading / when this PC has nothing. Holds a reference while shown. */
function useLocalEntry(a: AttachmentRef, expired: boolean, wanted: boolean): { entry: LocalEntry | null; loading: boolean } {
  const native = useNative();
  const client = useTarryClient();
  const [, force] = useState(0);
  const [done, setDone] = useState(() => entries.has(a.id));
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    let held: LocalEntry | null = null;
    void lookup(a, expired, native, client, tr('chat.attachment')).then((e) => {
      if (e) {
        e.refs++;
        held = e;
        if (!alive) {
          e.refs--;
          held = null;
          trimEntries();
          return;
        }
      }
      if (alive) {
        setDone(true);
        force((n) => n + 1);
      }
    });
    return () => {
      alive = false;
      if (held) {
        held.refs--;
        trimEntries();
      }
    };
    // a lookup is per transfer; `expired` only matters for the first one
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id, wanted]);
  const entry = wanted ? (entries.get(a.id) ?? null) : null;
  return { entry, loading: wanted && !done };
}

/**
 * A file: click to download. Images become a thumbnail, everything else a chip.
 * Files stay on the relay for 72 h after upload, then the chip reads "만료됨", unless this PC kept its own copy.
 * With `onDelete` (메모장) a small × removes the file after a confirmation.
 */
function AttachmentChip({ a, onDelete }: { a: AttachmentRef; onDelete?: (() => Promise<void>) | undefined }) {
  const { t } = useTranslation();
  const client = useTarryClient();
  const native = useNative();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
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
    setBusy(true);
    try {
      const file = await client.chat.fetchAttachment(a);
      const path = await native.saveDownload(file.name, file.bytes);
      toast.show(t('chat.fileSaved', { name: file.name }));
      // a toast alone looked like nothing happened: point at the file
      await native.revealDownload(path).catch(() => undefined);
    } catch (e) {
      toast.show(errMessage(e, t('chat.downloadFailed')), 'danger');
    } finally {
      setBusy(false);
    }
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

const Bubble = memo(function Bubble({ m, agentName, onEdit, onDeleteFile }: { m: ChatMessage; agentName: string; onEdit?: (id: string, text: string) => Promise<void>; onDeleteFile?: DeleteFile | undefined }) {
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
  return (
    <div className={`msg ${isUser ? 'msg-user' : 'msg-agent'}`} data-status={m.status}>
      <div className="msg-col">
        {!isUser && (
          <div className="msg-meta">
            <strong>{agentName}</strong>
          </div>
        )}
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
        {m.attachments.length > 0 && (
          <ul className="attach-list">
            {m.attachments.map((a) => (
              <li key={a.id}><AttachmentChip a={a} onDelete={onDeleteFile && isUser ? () => onDeleteFile(m.id, a) : undefined} /></li>
            ))}
          </ul>
        )}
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

export function MessageList({ messages, agentName, onEdit, onDeleteFile }: { messages: ChatMessage[]; agentName: string; onEdit?: (id: string, text: string) => Promise<void>; onDeleteFile?: DeleteFile }) {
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
                <Bubble m={m} agentName={agentName} onEdit={onEdit ? edit : undefined} onDeleteFile={onDeleteFile} />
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
