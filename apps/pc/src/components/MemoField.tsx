import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { MarkdownText, type ThemeSetting } from '@tarry/a2ui-react';
import { Textarea } from './ui';

interface MemoFieldProps {
  id: string;
  /** read out for the drawn memo, which is a button and so is not named by the field's label */
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  theme?: ThemeSetting;
  language?: 'ko' | 'en';
  onOpenUrl?: (url: string) => void;
}

/**
 * A memo that reads as Markdown and is edited as plain text: drawn while it rests, a text box once clicked.
 * An empty memo is always the text box, so there is something to type into.
 */
export function MemoField({ id, label, value, onChange, maxLength, placeholder, disabled, theme, language, onOpenUrl }: MemoFieldProps) {
  const [editing, setEditing] = useState(false);
  // the box keeps the height the user dragged it to, so swapping views never moves the buttons under it
  const [height, setHeight] = useState<number | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const focusNext = useRef(false);
  const drawn = !editing && value.trim() !== '';

  useEffect(() => {
    if (editing && focusNext.current) {
      focusNext.current = false;
      box.current?.focus();
    }
  }, [editing]);

  function open() {
    if (disabled) return;
    focusNext.current = true;
    setEditing(true);
  }
  function onClick(e: MouseEvent<HTMLDivElement>) {
    // a link in the memo opens; it does not start an edit
    if ((e.target as HTMLElement).closest('a')) return;
    open();
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    open();
  }

  if (drawn) {
    return (
      <div
        id={id}
        className={disabled ? 'input memo-view memo-view-disabled' : 'input memo-view'}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled || undefined}
        style={height ? { height } : undefined}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        <MarkdownText content={value} theme={theme} language={language} onOpenUrl={onOpenUrl} />
      </div>
    );
  }
  return (
    <Textarea
      ref={box}
      id={id}
      className="memo-input"
      value={value}
      maxLength={maxLength}
      disabled={disabled}
      placeholder={placeholder}
      style={height ? { height } : undefined}
      onChange={(e) => onChange(e.target.value)}
      // typing into an empty memo must not swap the box away under the cursor
      onFocus={() => setEditing(true)}
      onBlur={(e) => {
        if (e.currentTarget.offsetHeight > 0) setHeight(e.currentTarget.offsetHeight);
        setEditing(false);
      }}
    />
  );
}
