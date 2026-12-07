import { useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../components/Icon';
import { IconButton, useToast } from '../../components/ui';
import { formatBytes } from '../../lib/format';

/** PRD FILE-7: relay files are limited to 100 MB. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

export function Composer({ onSend, disabled, streaming, onCancel, offline, placeholder, hint }: { placeholder?: string; hint?: string; onSend: (text: string, files: File[]) => void; disabled?: boolean; streaming?: boolean; onCancel?: () => void; offline?: boolean }) {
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
      if (f.size > MAX_ATTACHMENT_BYTES) toast.show(`${f.name}은(는) 100MB를 넘어서 보낼 수 없어요`, 'danger');
      else ok.push(f);
    }
    setFiles((cur) => [...cur, ...ok]);
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div className="composer">
      {files.length > 0 && (
        <ul className="attach-list composer-files" aria-label="첨부 파일">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="attach-chip">
              <Icon name="paperclip" size={13} /> {f.name} <span className="muted">{formatBytes(f.size)}</span>
              <button type="button" className="chip-x" aria-label={`${f.name} 첨부 취소`} onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-box">
        <IconButton icon="paperclip" label="파일 첨부" onClick={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" multiple hidden data-testid="attach-input" onChange={(e) => addFiles(e.target.files)} />
        <textarea
          ref={taRef}
          rows={1}
          className="composer-input"
          placeholder={placeholder ?? (offline ? '지금 보내면 PC가 켜질 때 처리돼요' : '태리에게 무엇이든 맡겨 보세요')}
          aria-label="메시지 입력"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
          }}
          onKeyDown={onKeyDown}
        />
        {streaming ? (
          <button type="button" className="send-btn send-stop" aria-label="응답 멈추기" onClick={onCancel}><Icon name="x" size={18} /></button>
        ) : (
          <button type="button" className="send-btn" aria-label="보내기" disabled={!canSend} onClick={submit}><Icon name="send" size={18} /></button>
        )}
      </div>
      <p className="composer-hint muted small">Enter로 보내고 Shift+Enter로 줄을 바꿔요{hint ? ` · ${hint}` : ''}</p>
    </div>
  );
}
