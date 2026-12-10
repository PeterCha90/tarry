import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

export const NOTES_TABS = ['memo', 'notepad', 'storage'] as const;
export type NotesTab = (typeof NOTES_TABS)[number];
export const NOTES_TAB_KEY = 'tarry.pc.notesTab';

export const notesTabId = (tab: NotesTab) => `notes-tab-${tab}`;
export const notesPanelId = (tab: NotesTab) => `notes-panel-${tab}`;

/** 메모 / 메모장 / 저장소 switch at the top of the 보관소 pane. Arrow keys, Home and End move between the tabs. */
export function NotesTabs({ value, onChange }: { value: NotesTab; onChange: (tab: NotesTab) => void }) {
  const { t } = useTranslation();
  const refs = useRef<Partial<Record<NotesTab, HTMLButtonElement | null>>>({});
  const label: Record<NotesTab, string> = { memo: t('storage.tabMemo'), notepad: t('storage.tabNotepad'), storage: t('storage.tabStorage') };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = NOTES_TABS.indexOf(value);
    const next =
      e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? NOTES_TABS.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const tab = NOTES_TABS[(next + NOTES_TABS.length) % NOTES_TABS.length]!;
    onChange(tab);
    refs.current[tab]?.focus();
  };

  return (
    <div className="notes-tabs">
      <div className="segmented" role="tablist" aria-label={t('storage.tabs')} onKeyDown={onKeyDown}>
        {NOTES_TABS.map((tab) => (
          <button
            key={tab}
            ref={(el) => {
              refs.current[tab] = el;
            }}
            type="button"
            role="tab"
            id={notesTabId(tab)}
            aria-selected={value === tab}
            aria-controls={notesPanelId(tab)}
            tabIndex={value === tab ? 0 : -1}
            className={`seg${value === tab ? ' seg-active' : ''}`}
            onClick={() => onChange(tab)}
          >
            {label[tab]}
          </button>
        ))}
      </div>
    </div>
  );
}
