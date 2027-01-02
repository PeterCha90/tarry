import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { PageHeader } from '../../components/ui';
import { NotepadView } from '../notepad/NotepadView';
import { StorageBoard } from './StorageBoard';

const TABS = [
  { id: 'personal', label: 'storage.personalFolder' },
  { id: 'notepad', label: 'nav.notepad' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function StorageScreen() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const active: TabId = params.get('tab') === 'notepad' ? 'notepad' : 'personal';
  const buttons = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const select = (id: TabId) => {
    if (id === active) return;
    const next = new URLSearchParams(params);
    if (id === 'notepad') next.set('tab', id);
    else next.delete('tab');
    setParams(next);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const at = TABS.findIndex((tab) => tab.id === active);
    const to = { ArrowLeft: at - 1 + TABS.length, ArrowRight: at + 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const { id } = TABS[to % TABS.length]!;
    select(id);
    buttons.current[id]?.focus();
  };

  return (
    <div className="page">
      <PageHeader title={t('nav.storage')} />
      <div className="tabs storage-tabs" role="tablist" aria-label={t('nav.storage')} onKeyDown={onKeyDown}>
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            ref={(el) => void (buttons.current[id] = el)}
            type="button"
            role="tab"
            id={`storage-tab-${id}`}
            aria-selected={id === active}
            aria-controls={`storage-panel-${id}`}
            tabIndex={id === active ? 0 : -1}
            className={id === active ? 'tab tab-active' : 'tab'}
            onClick={(e) => {
              select(id);
              // a mouse click gives up the focus, so the note takes it; the keyboard (detail 0) keeps it
              if (id === 'notepad' && e.detail > 0) e.currentTarget.blur();
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {/* every panel exists so aria-controls has a target; only the selected one has content */}
      {TABS.map(({ id }) => (
        <div key={id} className="storage-panel" role="tabpanel" id={`storage-panel-${id}`} aria-labelledby={`storage-tab-${id}`} hidden={id !== active}>
          {id === active && (id === 'notepad' ? <NotepadView /> : <StorageBoard />)}
        </div>
      ))}
    </div>
  );
}
