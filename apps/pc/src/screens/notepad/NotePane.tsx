import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NotepadEditor, type EditorState, type NotepadEditorHandle } from '@tarry/notepad-editor';
import '@tarry/notepad-editor/styles.css';
import { noteFileName } from '@tarry/client';
import { Icon } from '../../components/Icon';
import { MenuButton } from '../../components/Menu';
import { Button, ConfirmDialog, IconButton, errMessage, useToast } from '../../components/ui';
import { useNotepadNote } from '../../data/hooks';
import { useNative, useTarryClient } from '../../data/provider';
import { MAX_ATTACHMENT_BYTES } from '../chat/Composer';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { NoteToolbar } from './NoteToolbar';
import { notePage, notePageGuides } from './notePdf';
import { createNoteImages, OLD_IMAGE_FOLDER_NAMES } from './noteImages';

/** Wait this long after the last keystroke before saving. */
export const AUTOSAVE_MS = 700;

type Status = 'saved' | 'saving' | 'failed';

/**
 * One open note: the editor plus its save state. The parent keys it by note id, so leaving a note is this
 * component unmounting, which is when the pending text is flushed and an empty note is dropped.
 *
 * Saving rules: one update in flight per note at most; edits made meanwhile are saved by one follow-up when it
 * lands. An update from another device replaces the text only when there are no unsaved local edits.
 */
export function NotePane({
  id,
  onText,
  onGone,
  onDeleted,
  leading,
}: {
  id: string;
  /** The text as it is now (also once at load), for the list row and the "is it empty" check. */
  onText: (id: string, text: string) => void;
  /** The note no longer exists on the server (deleted on another device). */
  onGone: (id: string) => void;
  onDeleted: (id: string) => void;
  /** Buttons at the start of the bar (the way back to a folded list). */
  leading?: ReactNode;
}) {
  const { t } = useTranslation();
  const client = useTarryClient();
  const notepad = client.notepad;
  const native = useNative();
  const toast = useToast();
  const { note } = useNotepadNote(id);
  // pictures: dropped or pasted ones become 저장소 files, and the note keeps a reference to each
  const tRef = useRef(t);
  tRef.current = t;
  const images = useMemo(
    () =>
      createNoteImages(client, {
        folderName: () => tRef.current('notepad.imageFolder'),
        oldFolderNames: OLD_IMAGE_FOLDER_NAMES,
        tooLarge: (name) => tRef.current('composer.tooLarge', { name }),
        maxBytes: MAX_ATTACHMENT_BYTES,
      }),
    [client],
  );
  // the picture folder had another name before
  useEffect(() => void images.renameOldFolder(), [images]);
  const cropLabels = useMemo(() => ({ done: t('notepad.cropDone'), reset: t('notepad.cropReset'), cancel: t('common.cancel'), frame: t('notepad.cropFrame') }), [t]);
  const [pagesOn, setPagesOn] = usePersistentFlag('tarry.pc.notePages', false);
  const pageGuides = useMemo(() => (pagesOn ? notePageGuides({ page: t('notepad.pageCut', { n: '{n}' }), total: t('notepad.pageTotal', { n: '{n}' }) }) : null), [pagesOn, t]);
  const editor = useRef<NotepadEditorHandle>(null);
  const [tools, setTools] = useState<EditorState>({ active: [], highlight: null });
  const [exporting, setExporting] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('saved');
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const text = useRef('');
  /** The last content the server is known to hold. */
  const saved = useRef('');
  /** `updatedAt` of the newest server state seen (own saves included), to tell a stale refetch from news. */
  const serverAt = useRef(0);
  const loaded = useRef(false);
  const inflight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);
  /** Nothing more to write: deleted here or elsewhere, or being dropped for being empty. */
  const closed = useRef(false);
  const latest = useRef({ onText, onGone, onDeleted });
  latest.current = { onText, onGone, onDeleted };

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const markGone = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    clearTimer();
    latest.current.onGone(id);
  }, [id]);

  const save = useCallback(async (): Promise<void> => {
    if (closed.current || !loaded.current) return;
    // the running save looks again for newer text when it lands
    if (inflight.current) return;
    if (text.current === saved.current) {
      setStatus('saved');
      return;
    }
    const sent = text.current;
    setStatus('saving');
    // resolves to the error, or null when the save went through
    const run: Promise<unknown> = notepad.update(id, sent).then(
      (row) => {
        saved.current = sent;
        serverAt.current = Math.max(serverAt.current, Date.parse(row.updatedAt) || 0);
        return null;
      },
      (e: unknown) => e ?? new Error(),
    );
    inflight.current = run.then(() => undefined);
    const failed = await run;
    inflight.current = null;
    if (failed !== null) {
      if ((failed as { code?: string }).code === 'note_not_found') return markGone();
      setFailure(errMessage(failed));
      setStatus('failed');
      return;
    }
    setFailure(null);
    if (closed.current) return;
    if (text.current === saved.current) setStatus('saved');
    // a pending debounce will do the follow-up itself
    else if (!timer.current) void save();
  }, [id, notepad, markGone]);

  // The first load and every refetch (another device wrote, or this note was deleted there).
  useEffect(() => {
    if (closed.current) return;
    if (note === null) return markGone();
    if (!note) return;
    const at = Date.parse(note.updatedAt) || 0;
    const first = !loaded.current;
    if (!first && at <= serverAt.current) return;
    serverAt.current = Math.max(serverAt.current, at);
    loaded.current = true;
    // unsaved local edits win: they are saved next and replace the remote text
    if (!first && (text.current !== saved.current || inflight.current)) return;
    saved.current = note.content;
    if (first || note.content !== text.current) {
      text.current = note.content;
      setValue(note.content);
      latest.current.onText(id, note.content);
    }
  }, [note, id, markGone]);

  const change = (md: string) => {
    text.current = md;
    setValue(md);
    latest.current.onText(id, md);
    if (closed.current) return;
    setStatus('saving');
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      void save();
    }, AUTOSAVE_MS);
  };

  const flush = useCallback(() => {
    clearTimer();
    void save();
  }, [save]);

  // Leaving: save what is pending, or drop the note when nothing was written. The drop waits a microtask so a
  // StrictMode remount (cleanup, then the same effect again) does not delete a note that is still open.
  useEffect(() => {
    alive.current = true;
    const onLeaveWindow = () => flush();
    window.addEventListener('blur', onLeaveWindow);
    window.addEventListener('pagehide', onLeaveWindow);
    return () => {
      alive.current = false;
      window.removeEventListener('blur', onLeaveWindow);
      window.removeEventListener('pagehide', onLeaveWindow);
      queueMicrotask(() => {
        if (alive.current) return;
        clearTimer();
        if (closed.current || !loaded.current) return;
        if (text.current.trim() === '') {
          closed.current = true;
          void (inflight.current ?? Promise.resolve()).then(() => notepad.remove(id)).catch(() => undefined);
        } else {
          void save();
        }
      });
    };
  }, [flush, save, notepad, id]);

  async function remove() {
    clearTimer();
    closed.current = true;
    await inflight.current;
    try {
      await notepad.remove(id);
    } catch (e) {
      closed.current = false;
      throw e;
    }
    latest.current.onDeleted(id);
  }

  /** Saves the note as a file in Downloads, pictures included, and shows where it went. */
  async function exportNote(kind: 'md' | 'pdf') {
    if (exporting || text.current.trim() === '') return;
    setExporting(true);
    try {
      const fallback = t('notepad.exportFallbackName');
      let name: string;
      let missing: number;
      let path: string;
      if (kind === 'pdf') {
        const note = await images.embed(text.current);
        name = noteFileName(text.current, fallback, 'pdf');
        missing = note.missing;
        path = await native.savePdf(name, await notePage(note.markdown, name.replace(/\.pdf$/, '')));
      } else {
        const file = await images.exportFile(text.current, fallback);
        ({ name, missing } = file);
        path = await native.saveDownload(name, file.bytes);
      }
      toast.show(missing > 0 ? t('notepad.exportMissing', { name, count: missing }) : t('chat.fileSaved', { name }), missing > 0 ? 'danger' : undefined);
      await native.revealDownload(path).catch(() => undefined);
    } catch (e) {
      toast.show(errMessage(e, t('notepad.exportFailed')), 'danger');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="np-main">
      <div className="np-bar" data-leading={leading ? '' : undefined}>
        {leading && <div className="np-bar-lead">{leading}</div>}
        {value !== null && (
          <NoteToolbar
            state={tools}
            onCommand={(name, color) => editor.current?.run(name, color)}
            onPictures={(files) => {
              const pictures = files.filter((f) => f.type.startsWith('image/'));
              if (pictures.length < files.length) toast.show(t('notepad.imageOnly'), 'danger');
              editor.current?.addImages(pictures);
            }}
          />
        )}
        {/* a word where there is room, only the sign in a narrow pane */}
        <div className="np-state muted small" role="status" aria-live="polite" title={status === 'failed' ? undefined : t(`notepad.${status}`)}>
          {status !== 'failed' && (
            <>
              {status === 'saving' ? <span className="spinner np-state-sign" /> : <Icon name="check" size={14} className="np-state-sign" />}
              <span className="np-state-word">{t(`notepad.${status}`)}</span>
            </>
          )}
        </div>
        <IconButton icon="pages" label={t('notepad.pages')} aria-pressed={pagesOn} className="np-pages-btn" onClick={() => setPagesOn(!pagesOn)} />
        <MenuButton
          icon="download"
          size={18}
          label={t('notepad.export')}
          busy={exporting}
          disabled={value === null || value.trim() === ''}
          items={[
            { id: 'pdf', label: t('notepad.exportPdf'), onSelect: () => void exportNote('pdf') },
            { id: 'md', label: t('notepad.exportMd'), onSelect: () => void exportNote('md') },
          ]}
        />
        <IconButton icon="trash" label={t('notepad.delete')} onClick={() => setConfirmDelete(true)} />
      </div>
      {status === 'failed' && (
        <div className="np-fail small" role="alert">
          <span className="np-state-error">{t('notepad.saveFailed')}</span>
          {failure && <span className="muted np-state-why">{failure}</span>}
          <Button size="sm" variant="ghost" onClick={flush}>{t('notepad.retry')}</Button>
        </div>
      )}
      <div className="np-editor">
        {value !== null && (
          <NotepadEditor
            ref={editor}
            onState={setTools}
            pageGuides={pageGuides}
            value={value}
            onChange={change}
            placeholder={t('notepad.placeholder')}
            // not while a tab has the focus: the arrow keys would then move the caret instead of the tab
            autoFocus={!document.activeElement?.closest('[role="tab"]')}
            editable
            resolveImage={images.resolve}
            uploadImage={images.upload}
            uploadingLabel={t('notepad.uploadingImage')}
            togglePlaceholder={t('notepad.togglePlaceholder')}
            toggleLabel={t('notepad.toggle')}
            pageBreakLabel={t('notepad.pageBreak')}
            cropLabels={cropLabels}
            onRejectedFiles={() => toast.show(t('notepad.imageOnly'), 'danger')}
            onImageError={(e, file) => {
              toast.show(t('notepad.imageFailed', { name: file.name, error: errMessage(e) }), 'danger');
            }}
          />
        )}
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title={t('notepad.deleteTitle')}
        message={t('notepad.deleteBody')}
        confirmLabel={t('notepad.delete')}
        onConfirm={remove}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}
