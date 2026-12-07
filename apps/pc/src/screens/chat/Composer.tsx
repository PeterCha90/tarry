import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { IconButton, useToast } from '../../components/ui';
import { defaultAgentName } from '../../i18n';
import { useProfile } from '../../data/hooks';
import { formatBytes } from '../../lib/format';

/** PRD FILE-7: relay files are limited to 100 MB. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

export function Composer({ onSend, disabled, streaming, onCancel, offline, placeholder, hint }: { placeholder?: string; hint?: string; onSend: (text: string, files: File[]) => void; disabled?: boolean; streaming?: boolean; onCancel?: () => void; offline?: boolean }) {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();

  const canSend = !disabled && (text.trim().length > 0 || files.length > 0);

  function submit() {
    if (!canSend) return;
    onSend(text, files);
    setText('');
    setFiles([]);
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = 'auto';
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Korean IME: Enter that commits a composition must not send.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const ok: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > MAX_ATTACHMENT_BYTES) toast.show(t('composer.tooLarge', { name: f.name }), 'danger');
      else ok.push(f);
    }
    setFiles((cur) => [...cur, ...ok]);
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div className="composer">
      {files.length > 0 && (
        <ul className="attach-list composer-files" aria-label={t('composer.attachments')}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="attach-chip">
              <Icon name="paperclip" size={13} /> {f.name} <span className="muted">{formatBytes(f.size)}</span>
              <button type="button" className="chip-x" aria-label={t('composer.removeAttachment', { name: f.name })} onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-box">
        <IconButton icon="paperclip" label={t('composer.attach')} onClick={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" multiple hidden data-testid="attach-input" onChange={(e) => addFiles(e.target.files)} />
        <textarea
          ref={taRef}
          rows={1}
          className="composer-input"
          placeholder={placeholder ?? (offline ? t('composer.placeholderOffline') : t('composer.placeholder', { name: profile?.agent.name ?? defaultAgentName() }))}
          aria-label={t('composer.input')}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
          }}
          onKeyDown={onKeyDown}
        />
        {streaming ? (
          <button type="button" className="send-btn send-stop" aria-label={t('composer.stop')} onClick={onCancel}><Icon name="x" size={18} /></button>
        ) : (
          <button type="button" className="send-btn" aria-label={t('composer.send')} disabled={!canSend} onClick={submit}><Icon name="send" size={18} /></button>
        )}
      </div>
      <p className="composer-hint muted small">{t('composer.hint')}{hint ? ` · ${hint}` : ''}</p>
    </div>
  );
}
