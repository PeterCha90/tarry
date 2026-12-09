import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { IconButton, useToast } from '../../components/ui';
import { defaultAgentName } from '../../i18n';
import { useProfile } from '../../data/hooks';
import type { UploadProgress } from '../../data/ports';
import { formatBytes } from '../../lib/format';
import { filterSlashItems, slashQuery, type AgentCatalog, type SlashItem } from '@tarry/shared';
import { SlashMenu, slashOptionId } from './SlashMenu';
import { useFileDrop } from '../../lib/useFileDrop';
import { clearDraft, getDraft, setDraft } from './drafts';

/** PRD FILE-7: relay files are limited to 100 MB. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

const percentOf = (p: { sent: number; total: number } | undefined): number => (p && p.total > 0 ? Math.min(100, Math.floor((p.sent / p.total) * 100)) : 0);

/**
 * As tall as its text, up to 180px. A hidden box has nothing to measure (its scroll height reads 0): it keeps the
 * one-row default instead of being squashed to 0px, which is how it used to look once it was shown again.
 */
function fitHeight(el: HTMLTextAreaElement): void {
  el.style.height = 'auto';
  if (el.scrollHeight > 0) el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
}

export function Composer({
  onSend,
  disabled,
  streaming,
  onCancel,
  offline,
  placeholder,
  hint,
  dropTarget,
  slashCatalog,
  draftKey,
  dropActive = true,
}: {
  placeholder?: string;
  hint?: string;
  /** Resolves `false` when sending failed: the text and files stay so the user can retry. */
  onSend: (text: string, files: File[], onUploadProgress: (p: UploadProgress) => void) => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  streaming?: boolean;
  onCancel?: () => void;
  offline?: boolean;
  /** Element that accepts dropped files (default: the composer itself). */
  dropTarget?: RefObject<HTMLElement | null>;
  /** Commands and skills offered after a leading "/". Leave out (notes) or null to turn the menu off. */
  slashCatalog?: AgentCatalog | null;
  /**
   * Conversation whose draft this box shows. The caller must remount the Composer (`key`) when it changes, so the
   * state below (slash menu, upload progress, dismissed flag) never leaks from one conversation to the next.
   */
  draftKey?: string;
  /** false: leave drag and drop to someone else (the 저장소 tab shares this pane). */
  dropActive?: boolean;
}) {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const [text, setText] = useState(() => (draftKey ? getDraft(draftKey).text : ''));
  const [files, setFiles] = useState<File[]>(() => (draftKey ? getDraft(draftKey).files : []));
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const toast = useToast();
  // upload progress per attachment index; null when nothing is uploading
  const [progress, setProgress] = useState<Record<number, { sent: number; total: number }> | null>(null);
  const uploading = progress !== null;

  const slashId = useId();
  const [active, setActive] = useState(0);
  // Esc hides the menu until the next edit
  const [dismissed, setDismissed] = useState(false);
  const query = slashCatalog ? slashQuery(text) : null;
  const slashItems = useMemo(() => (query === null ? [] : filterSlashItems(slashCatalog ?? null, query)), [slashCatalog, query]);
  const menuOpen = slashItems.length > 0 && !dismissed;
  const activeIndex = Math.min(active, Math.max(0, slashItems.length - 1));

  // draftKey never changes for a mounted instance, so this cannot write into another conversation's draft
  useEffect(() => {
    if (draftKey) setDraft(draftKey, { text, files });
  }, [draftKey, text, files]);

  // a restored multi-line draft must fit on mount; onChange only handles typing
  useLayoutEffect(() => {
    if (taRef.current) fitHeight(taRef.current);
  }, []);

  // The box may mount, or be re-wrapped, while it cannot be measured: 메모장 keeps the memo view mounted but hidden
  // behind the storage tab. It is fitted again whenever its width changes, which covers being shown, a resized
  // window and the side panels opening.
  useEffect(() => {
    const el = taRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canSend = !disabled && !uploading && (text.trim().length > 0 || files.length > 0);

  function resetBox() {
    setText('');
    setDismissed(false);
    setFiles([]);
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = 'auto';
    });
  }

  async function submit() {
    if (!canSend) return;
    // the conversation the send started in: the user may switch rooms while an upload runs
    const key = draftKey;
    if (files.length === 0) {
      void onSend(text, [], () => undefined);
      if (key) clearDraft(key);
      resetBox();
      return;
    }
    // with attachments the box stays until the upload is done, so its progress is visible
    setProgress({});
    try {
      const ok = await onSend(text, files, (p) => setProgress((cur) => (cur ? { ...cur, [p.index]: { sent: p.sent, total: p.total } } : cur)));
      if (ok !== false) {
        if (key) clearDraft(key);
        resetBox();
      }
    } catch {
      // the caller reports the error; keep the draft
    } finally {
      setProgress(null);
    }
  }

  function pickSlash(item: SlashItem) {
    setText(`/${item.name} `);
    setDismissed(false);
    taRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Korean IME: keys that drive a composition (Enter, arrows, Tab, Esc) must not act on the menu or send.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (menuOpen) {
      const n = slashItems.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((activeIndex + 1) % n);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((activeIndex - 1 + n) % n);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        pickSlash(slashItems[activeIndex]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissed(true);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  function addFiles(list: Iterable<File> | null) {
    if (!list || uploading) return;
    const ok: File[] = [];
    for (const f of list) {
      if (f.size > MAX_ATTACHMENT_BYTES) toast.show(t('composer.tooLarge', { name: f.name }), 'danger');
      else ok.push(f);
    }
    setFiles((cur) => [...cur, ...ok]);
    if (fileRef.current) fileRef.current.value = '';
  }

  const dragging = useFileDrop(dropTarget ?? rootRef, addFiles, !disabled && !uploading, dropActive);

  return (
    <div className="composer" ref={rootRef}>
      {dragging && (
        <div className="drop-overlay" data-testid="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <Icon name="paperclip" size={22} />
            <span>{t('composer.dropHere')}</span>
          </div>
        </div>
      )}
      {files.length > 0 && (
        <ul className="attach-list composer-files" aria-label={t('composer.attachments')}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="attach-chip" data-uploading={uploading || undefined}>
              <Icon name="paperclip" size={13} /> {f.name} <span className="muted">{formatBytes(f.size)}</span>
              {uploading ? (
                <>
                  <span
                    className="upload-bar"
                    role="progressbar"
                    aria-label={t('composer.uploadProgress', { name: f.name })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percentOf(progress[i])}
                  >
                    <span className="upload-bar-fill" style={{ width: `${percentOf(progress[i])}%` }} />
                  </span>
                  <span className="upload-pct small muted">{percentOf(progress[i])}%</span>
                </>
              ) : (
                <button type="button" className="chip-x" aria-label={t('composer.removeAttachment', { name: f.name })} onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}>
                  <Icon name="x" size={12} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {menuOpen && (
        <SlashMenu id={slashId} label={t('composer.slashLabel')} items={slashItems} activeIndex={activeIndex} onHover={setActive} onPick={pickSlash} />
      )}
      <div className="composer-box">
        <IconButton icon="paperclip" label={t('composer.attach')} disabled={uploading} onClick={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" multiple hidden data-testid="attach-input" onChange={(e) => addFiles(e.target.files ? Array.from(e.target.files) : null)} />
        <textarea
          ref={taRef}
          rows={1}
          className="composer-input"
          placeholder={placeholder ?? (offline ? t('composer.placeholderOffline') : t('composer.placeholder', { name: profile?.agent.name ?? defaultAgentName() }))}
          aria-label={t('composer.input')}
          {...(slashCatalog
            ? {
                'aria-controls': menuOpen ? slashId : undefined,
                'aria-activedescendant': menuOpen ? slashOptionId(slashId, activeIndex) : undefined,
              }
            : {})}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setDismissed(false);
            fitHeight(e.target);
          }}
          onKeyDown={onKeyDown}
        />
        {streaming ? (
          <button type="button" className="send-btn send-stop" aria-label={t('composer.stop')} onClick={onCancel}><Icon name="x" size={18} /></button>
        ) : (
          <button type="button" className="send-btn" aria-label={t('composer.send')} disabled={!canSend} onClick={() => void submit()}><Icon name="send" size={18} /></button>
        )}
      </div>
      <p className="composer-hint muted small">{t('composer.hint')}{hint ? ` · ${hint}` : ''}</p>
    </div>
  );
}
