import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_COLORS, HIGHLIGHT_SWATCHES, type EditorCommand, type EditorState, type HighlightColor } from '@tarry/notepad-editor';
import { Icon } from '../../components/Icon';

const COLOR_KEY = 'tarry.pc.noteHighlight';
function readColor(): HighlightColor {
  try {
    const saved = localStorage.getItem(COLOR_KEY);
    return HIGHLIGHT_COLORS.find((c) => c === saved) ?? DEFAULT_HIGHLIGHT;
  } catch {
    return DEFAULT_HIGHLIGHT;
  }
}

/**
 * The editing tools above an open note, the same ones the phone has. A press never takes the focus, so the selection
 * a tool works on stays. The highlighter is two buttons: one that uses the last colour, one that opens the palette.
 */
export function NoteToolbar({ state, onCommand, onPictures }: { state: EditorState; onCommand: (name: EditorCommand, color?: HighlightColor | null) => void; onPictures: (files: File[]) => void }) {
  const { t } = useTranslation();
  const [color, setColor] = useState(readColor);
  const [palette, setPalette] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!palette) return;
    const outside = (e: PointerEvent) => {
      if (!picker.current?.contains(e.target as Node)) setPalette(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // only the palette closes, not what lies under it
      e.stopPropagation();
      setPalette(false);
      if (picker.current?.contains(document.activeElement)) opener.current?.focus();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [palette]);

  const pick = (next: HighlightColor | null) => {
    setPalette(false);
    if (next) {
      setColor(next);
      try {
        localStorage.setItem(COLOR_KEY, next);
      } catch {
        // remembered for this run only
      }
    }
    // the colour that is already there would be taken off: picking it in the palette keeps it
    if (next === null || next !== state.highlight) onCommand('highlight', next);
  };

  const tool = (name: EditorCommand, label: string, face: ReactNode) => (
    <button type="button" className="np-tool" aria-label={label} title={label} aria-pressed={name === 'undo' || name === 'redo' ? undefined : state.active.includes(name)} onClick={() => onCommand(name)}>
      {face}
    </button>
  );

 // aria-disabled, not disabled: a press on a disabled button would take the focus out of the text
  const shift = (name: 'indent' | 'outdent', label: string, can: boolean | undefined) => (
    <button type="button" className="np-tool" aria-label={label} title={label} aria-disabled={!can} onClick={() => can && onCommand(name)}>
      <Icon name={name} size={17} />
    </button>
  );

  return (
    <div className="np-tools" role="toolbar" aria-label={t('notepad.toolbar')} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="np-tool" aria-label={t('notepad.toolPicture')} title={t('notepad.toolPicture')} onClick={() => files.current?.click()}>
        <Icon name="image" size={17} />
      </button>
      <input
        ref={files}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="note-picture-input"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          // the same file can be picked again
          e.target.value = '';
          if (picked.length > 0) onPictures(picked);
        }}
      />
      <span className="np-tool-line" />
      {tool('heading', t('notepad.toolHeading'), <b>H</b>)}
      {tool('bold', t('notepad.toolBold'), <b>B</b>)}
      {tool('underline', t('notepad.toolUnderline'), <u>U</u>)}
      {tool('strike', t('notepad.toolStrike'), <s>S</s>)}
      <div className="np-tool-pair" ref={picker}>
        <button type="button" className="np-tool" aria-label={t('notepad.toolHighlight')} title={t('notepad.toolHighlight')} aria-pressed={state.highlight !== null} onClick={() => onCommand('highlight', state.highlight ?? color)}>
          <span className="np-tool-marker" style={{ background: HIGHLIGHT_SWATCHES[state.highlight ?? color] }}>A</span>
        </button>
        <button ref={opener} type="button" className="np-tool np-tool-more" aria-label={t('notepad.highlightColor')} title={t('notepad.highlightColor')} aria-haspopup="true" aria-expanded={palette} onClick={() => setPalette((v) => !v)}>
          <Icon name="chevron-down" size={12} />
        </button>
        {palette && (
          <div className="np-palette" role="group" aria-label={t('notepad.highlightColor')}>
            {HIGHLIGHT_COLORS.map((c) => (
              <button key={c} type="button" className="np-swatch" style={{ background: HIGHLIGHT_SWATCHES[c] }} aria-label={t(`notepad.color.${c}`)} title={t(`notepad.color.${c}`)} aria-pressed={state.highlight === c} onClick={() => pick(c)} />
            ))}
            <button type="button" className="np-swatch np-swatch-none" aria-label={t('notepad.highlightNone')} title={t('notepad.highlightNone')} disabled={state.highlight === null} onClick={() => pick(null)}>
              <Icon name="x" size={14} />
            </button>
          </div>
        )}
      </div>
      <span className="np-tool-line" />
      {tool('bulletList', t('notepad.toolBullet'), <Icon name="list" size={17} />)}
      {tool('taskList', t('notepad.toolTask'), <Icon name="todo" size={17} />)}
      {tool('toggle', t('notepad.toolToggle'), <Icon name="toggle" size={17} />)}
      {tool('quote', t('notepad.toolQuote'), <Icon name="quote" size={17} />)}
      <span className="np-tool-line" />
      {shift('outdent', t('notepad.toolOutdent'), state.canOutdent)}
      {shift('indent', t('notepad.toolIndent'), state.canIndent)}
      <span className="np-tool-line" />
      {tool('undo', t('notepad.toolUndo'), <Icon name="undo" size={17} />)}
      {tool('redo', t('notepad.toolRedo'), <Icon name="redo" size={17} />)}
    </div>
  );
}
