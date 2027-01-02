import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { noteHeadLines } from '@tarry/client';
import { Button, EmptyState, IconButton, Spinner, errMessage, useToast } from '../../components/ui';
import { useCoreStatus, useNotepad } from '../../data/hooks';
import { formatDate, formatTime, isSameDay } from '../../lib/format';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { usePersistentString } from '../../lib/usePersistentString';
import { NoteChat } from './NoteChat';
import { NotePane } from './NotePane';

export const NOTEPAD_NOTE_KEY = 'tarry.pc.notepadNote';
export const NOTEPAD_LIST_COLLAPSED_KEY = 'tarry.pc.notepadListCollapsed';

/** Today shows the time, any other day the date. */
const shortDate = (iso: string, now: Date = new Date()): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return isSameDay(d, now) ? formatTime(d) : formatDate(d, false);
};

/**
 * 메모장: Markdown notes in two panes. The list on the left, the open note in the editor on the right. Which note
 * is open is remembered per device; the editor and its saving live in `NotePane`. The list folds away to give the
 * note the whole width (remembered per device too); the note's bar then carries the way back and 새 기록.
 */
/** A file dragged from the OS. */
const isFileDrag = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');

export function NotepadView() {
  // Only the note text (a picture) and the small chat take a dropped file. Anywhere else on this tab the drop is refused,
  // otherwise the webview would open the dropped file in place of the app.
  useEffect(() => {
    const guard = (e: DragEvent) => {
      if (!isFileDrag(e) || (e.target instanceof Element && e.target.closest('.ProseMirror, .note-chat'))) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    return () => {
      window.removeEventListener('dragover', guard);
      window.removeEventListener('drop', guard);
    };
  }, []);
  const { t } = useTranslation();
  const toast = useToast();
  const { notes, loading, create } = useNotepad();
  // the small chat belongs to AI: not offered until the account is known to have it on
  const ai = useCoreStatus().aiEnabled === true;
  const [lastOpened, setLastOpened] = usePersistentString<string>(NOTEPAD_NOTE_KEY, '');
  const [listCollapsed, setListCollapsed] = usePersistentFlag(NOTEPAD_LIST_COLLAPSED_KEY, false);
  const [openId, setOpenId] = useState<string | null>(null);
  // the open note's text as typed, so its list row and the "is it empty" check do not wait for a save
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  /** Notes found deleted on another device: the list may still show them until it refetches. */
  const gone = useRef(new Set<string>());
  const creating = useRef(false);
  const paneRef = useRef<HTMLDivElement>(null);

  // Open the remembered note, else the newest one; with no notes the empty state shows.
  useEffect(() => {
    if (openId !== null || loading) return;
    const list = notes.filter((n) => !gone.current.has(n.id));
    const next = list.find((n) => n.id === lastOpened) ?? list[0];
    if (next) setOpenId(next.id);
  }, [openId, loading, notes, lastOpened]);

  const open = useCallback(
    (id: string) => {
      if (id === openId) return;
      setDraft(null);
      setOpenId(id);
      setLastOpened(id);
    },
    [openId, setLastOpened],
  );

  const onText = useCallback((id: string, text: string) => setDraft({ id, text }), []);

  /** Close `id` and open the newest note that is left. */
  const leave = useCallback(
    (id: string) => {
      const next = notes.find((n) => n.id !== id && !gone.current.has(n.id));
      setDraft(null);
      setOpenId(next?.id ?? null);
      if (next) setLastOpened(next.id);
    },
    [notes, setLastOpened],
  );

  const onGone = useCallback(
    (id: string) => {
      gone.current.add(id);
      toast.show(t('notepad.goneElsewhere'));
      leave(id);
    },
    [leave, toast, t],
  );

  const onDeleted = useCallback(
    (id: string) => {
      gone.current.add(id);
      leave(id);
    },
    [leave],
  );

  async function newNote() {
    if (creating.current) return;
    // an empty note is already open: write there instead of piling up another
    if (openId !== null && draft?.id === openId && draft.text.trim() === '') {
      paneRef.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea')?.focus();
      return;
    }
    creating.current = true;
    try {
      const note = await create();
      setDraft({ id: note.id, text: '' });
      setOpenId(note.id);
      setLastOpened(note.id);
    } catch (e) {
      toast.show(errMessage(e), 'danger');
    } finally {
      creating.current = false;
    }
  }

  if (loading && notes.length === 0) {
    return (
      <div className="np np-center">
        <Spinner />
      </div>
    );
  }

  if (notes.length === 0 && openId === null) {
    return (
      <div className="np np-center">
        <EmptyState
          icon="file"
          title={t('notepad.emptyTitle')}
          hint={t('notepad.emptyBody')}
          action={<Button variant="primary" icon="plus" onClick={() => void newNote()}>{t('notepad.newNote')}</Button>}
        />
        {ai && <NoteChat noteId={null} />}
      </div>
    );
  }

  return (
    <div className="np" data-list={listCollapsed ? 'closed' : 'open'}>
      <aside className="np-side" id="notepad-list" hidden={listCollapsed}>
        <div className="np-side-head">
          <Button className="np-new" variant="secondary" icon="plus" onClick={() => void newNote()}>{t('notepad.newNote')}</Button>
          <IconButton icon="chevron-left" label={t('notepad.collapseList')} aria-expanded aria-controls="notepad-list" onClick={() => setListCollapsed(true)} />
        </div>
        <ul className="np-list" aria-label={t('notepad.listLabel')}>
          {notes.filter((n) => !gone.current.has(n.id)).map((n) => {
            const mine = draft?.id === n.id;
            const { title, preview } = noteHeadLines(mine ? draft.text.slice(0, 240) : n.head);
            const name = title || t('notepad.untitled');
            return (
              <li key={n.id}>
                <button type="button" className={`np-row${n.id === openId ? ' is-active' : ''}`} aria-label={name} aria-current={n.id === openId ? 'true' : undefined} onClick={() => open(n.id)}>
                  <span className={`np-row-title truncate${title ? '' : ' muted'}`}>{name}</span>
                  <span className="np-row-meta">
                    <span className="np-row-preview truncate muted">{preview}</span>
                    <span className="np-row-date muted">{shortDate(n.updatedAt)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      <div className="np-pane" ref={paneRef}>
        {openId !== null && (
          <NotePane
            key={openId}
            id={openId}
            onText={onText}
            onGone={onGone}
            onDeleted={onDeleted}
            leading={
              listCollapsed ? (
                <>
                  <IconButton icon="chevron-right" label={t('notepad.expandList')} aria-expanded={false} aria-controls="notepad-list" onClick={() => setListCollapsed(false)} />
                  <IconButton icon="plus" label={t('notepad.newNote')} onClick={() => void newNote()} />
                </>
              ) : null
            }
          />
        )}
      </div>
      {ai && <NoteChat noteId={openId} />}
    </div>
  );
}
