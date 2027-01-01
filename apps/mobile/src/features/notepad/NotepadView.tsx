import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { noteHeadLines } from '@tarry/client';
import { useTr } from '@/i18n';
import { useCoreStatus, useNotepad } from '@/data/hooks';
import type { NotepadHead, NotepadNote } from '@/data/ports';
import { formatDateShort } from '@/lib/format';
import { useTheme } from '@/theme';
import { AppText, Button, EmptyState, Icon, IconButton, ListRow, PressableScale, Separator } from '@/ui/primitives';
import { afterSheetsClose, Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { sharePdf, shareTextFile } from '@/native/noteFiles';
import { cutPicture } from '@/native/notePicture';
import { buildNoteExport } from './noteImages';
import { NoteChat } from './NoteChat';
import { NotepadEditor, type NotepadEditorHandle } from './NotepadEditor';
import { useNoteImageResolver } from './useNoteImages';
import { useNoteSession } from './useNoteSession';

/**
 * 메모장 tab of 보관소: the user's long-form notes. The list, or one note open in place of it (state of this tab,
 * not a route, so leaving the tab leaves the note too).
 */
/**
 * `onEditingChange` says whether a note is open in the editor (or the small chat is open over the tab). The chat screen turns its sideways swipe off only
 * then: the editor is a web view where a sideways drag selects text, while the list of notes has nothing like it.
 */
export function NotepadView({ onEditingChange }: { onEditingChange?: (editing: boolean) => void } = {}) {
  const [open, setOpen] = useState<NotepadNote | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const ai = useCoreStatus().aiEnabled === true;
  // turned off with the chat open: it must not come back by itself when AI is on again
  if (!ai && chatOpen) setChatOpen(false);
  const editing = open !== null || (ai && chatOpen);
  const report = useRef(onEditingChange);
  report.current = onEditingChange;
  useEffect(() => {
    report.current?.(editing);
  }, [editing]);
  // leaving the tab (or 보관소) with a note open: the swipe is not held off by an editor that is gone
  useEffect(() => () => report.current?.(false), []);
  return (
    <View style={{ flex: 1 }}>
      {open ? <NoteScreen key={open.id} note={open} onClose={() => setOpen(null)} /> : <NoteList onOpen={setOpen} />}
      {ai ? <NoteChat noteId={open?.id ?? null} open={chatOpen} onOpenChange={setChatOpen} /> : null}
    </View>
  );
}

function NoteList({ onOpen }: { onOpen: (note: NotepadNote) => void }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { notes, loading, get, create } = useNotepad();
  // one note opens at a time: a second tap while the first is being fetched does nothing
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const guarded = useCallback(async (job: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await job();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const openNote = (id: string) =>
    guarded(async () => {
      const res = await get(id);
      if (!res.ok) toast.show({ message: tr('notepad.loadFailed'), tone: 'danger' });
      else if (!res.value) toast.show({ message: tr('notepad.goneElsewhere'), tone: 'info' });
      else onOpen(res.value);
    });

  const newNote = () =>
    guarded(async () => {
      const res = await create('');
      if (res.ok) onOpen(res.value);
      else toast.show({ message: res.error, tone: 'danger' });
    });

  return (
    <View style={{ flex: 1 }} testID="notepad-view">
      <View style={[styles.bar, { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }]}>
        <Button label={tr('notepad.new')} icon="add" size="sm" fullWidth={false} disabled={busy} onPress={() => void newNote()} testID="notepad-new" />
      </View>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={t.colors.primary} />
        </View>
      ) : (
        <FlatList
          testID="notepad-list"
          data={notes}
          keyExtractor={(n) => n.id}
          renderItem={({ item }) => <NoteRow note={item} onPress={() => void openNote(item.id)} />}
          ItemSeparatorComponent={Separator}
          ListEmptyComponent={<EmptyState icon="document-text-outline" title={tr('notepad.emptyTitle')} description={tr('notepad.emptyBody')} />}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 80 /* the last row clears the chat button */ }}
          keyboardShouldPersistTaps="handled"
        />
      )}
    </View>
  );
}

function NoteRow({ note, onPress }: { note: NotepadHead; onPress: () => void }) {
  const tr = useTr();
  const t = useTheme();
  const { title, preview } = noteHeadLines(note.head);
  return (
    <ListRow
      testID={`notepad-note-${note.id}`}
      title={title || tr('notepad.untitled')}
      {...(preview ? { subtitle: preview } : {})}
      right={
        <AppText variant="caption" tone="muted" style={{ marginLeft: t.spacing.sm }}>
          {formatDateShort(note.updatedAt)}
        </AppText>
      }
      onPress={onPress}
    />
  );
}

/** Whether the page cuts are shown, for every note until the app is closed. */
let pagesShown = false;

function NoteScreen({ note, onClose }: { note: NotepadNote; onClose: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const session = useNoteSession({
    note,
    onGone: () => {
      toast.show({ message: tr('notepad.goneElsewhere'), tone: 'info' });
      onClose();
    },
  });
  const leaving = useRef(false);
  const images = useNoteImageResolver();
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);

  const editor = useRef<NotepadEditorHandle>(null);
  const [exportSheet, setExportSheet] = useState(false);
  const [pages, setPages] = useState(pagesShown);
  const togglePages = () => {
    pagesShown = !pages;
    setPages(pagesShown);
  };

  const exportNote = async (kind: 'pdf' | 'md') => {
    setExportSheet(false);
    if (exportingRef.current) return;
    const markdown = session.text();
    if (markdown.trim() === '') return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const out = await buildNoteExport(markdown, tr('notepad.exportFallbackName'), images.resolve, cutPicture);
      if (!out) return;
      // the sheet leaves before the system's share sheet comes (iOS shows one at a time)
      await new Promise<void>((go) => setTimeout(() => afterSheetsClose(go), 60));
      if (kind === 'pdf') {
        const html = await editor.current?.printPage(out.text, out.pdfName.replace(/\.pdf$/, ''));
        if (!html) throw new Error('no page to print');
        await sharePdf(out.pdfName, html);
      } else {
        await shareTextFile(out.fileName, out.text);
      }
      if (out.missing > 0) toast.show({ message: tr('notepad.exportMissing', { count: out.missing }), tone: 'warning' });
    } catch {
      toast.show({ message: tr('notepad.exportFailed'), tone: 'danger' });
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const back = useCallback(async () => {
    if (leaving.current) return;
    leaving.current = true;
    try {
      if (await session.leave()) return onClose();
      // the save failed (offline, most likely): the text stays on screen, and the choice to give it up is the user's
      Alert.alert(tr('notepad.leaveTitle'), tr('notepad.leaveBody'), [
        { text: tr('notepad.leaveStay'), style: 'cancel' },
        { text: tr('notepad.leaveAnyway'), style: 'destructive', onPress: onClose },
      ]);
    } finally {
      leaving.current = false;
    }
  }, [session, onClose, tr]);

  // Android back button: leaves the note, not the whole screen
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      void backRef.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  const confirmDelete = () => {
    Alert.alert(tr('notepad.deleteTitle'), tr('notepad.deleteBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: () =>
          void session.discard().then((ok) => {
            if (ok) onClose();
            else toast.show({ message: tr('notepad.saveFailed'), tone: 'danger' });
          }),
      },
    ]);
  };

  const failed = session.status.kind === 'failed' ? session.status : null;
  const statusText = failed ? (failed.message ?? tr('notepad.saveFailed')) : session.status.kind === 'saving' ? tr('notepad.saving') : tr('notepad.saved');

  return (
    <View style={{ flex: 1 }} testID="notepad-note">
      <View style={[styles.header, { paddingHorizontal: t.spacing.lg }]}>
        <PressableScale testID="notepad-back" accessibilityRole="button" accessibilityLabel={tr('notepad.backLabel')} onPress={() => void back()} haptics hitSlop={8} style={styles.back}>
          <Icon name="chevron-back" size={22} color={t.colors.primary} />
          <AppText weight="medium" tone="primary">
            {tr('notepad.back')}
          </AppText>
        </PressableScale>
        <View style={styles.status}>
          {failed ? (
            <PressableScale testID="notepad-save-state" accessibilityRole="button" accessibilityLabel={statusText} accessibilityHint={tr('notepad.saveRetry')} onPress={session.retry} hitSlop={8}>
              <AppText variant="caption" tone="danger" weight="medium" numberOfLines={2} style={{ textAlign: 'center' }}>
                {statusText}
              </AppText>
            </PressableScale>
          ) : (
            <AppText variant="caption" tone="muted" testID="notepad-save-state">
              {statusText}
            </AppText>
          )}
        </View>
        <IconButton name="documents-outline" label={tr('notepad.pages')} {...(pages ? { color: t.colors.primary } : {})} onPress={togglePages} testID="notepad-pages" />
        <IconButton name="share-outline" label={tr('notepad.export')} onPress={() => (session.text().trim() === '' ? undefined : setExportSheet(true))} disabled={exporting} testID="notepad-export" />
        <IconButton name="trash-outline" label={tr('notepad.delete')} onPress={confirmDelete} testID="notepad-delete" />
      </View>
      {/* The web view fills the rest. It is an in-flow child of the screen's keyboard view, so it ends above the
          keyboard and the line being typed stays in sight. */}
      <NotepadEditor ref={editor} noteId={note.id} initialContent={note.content} {...(session.remote !== undefined ? { remoteContent: session.remote } : {})} editable pages={pages} onChange={session.change} />
      <Sheet visible={exportSheet} onClose={() => setExportSheet(false)} title={tr('notepad.export')}>
        <ListRow icon="document-outline" title={tr('notepad.exportPdf')} onPress={() => void exportNote('pdf')} testID="note-export-pdf" />
        <Separator />
        <ListRow icon="document-text-outline" title={tr('notepad.exportMd')} onPress={() => void exportNote('md')} testID="note-export-md" />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', justifyContent: 'flex-end' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  back: { flexDirection: 'row', alignItems: 'center', minWidth: 72 },
  status: { flex: 1, alignItems: 'center' },
});
