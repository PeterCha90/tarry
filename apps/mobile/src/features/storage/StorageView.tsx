import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { STORAGE_MAX_DEPTH, storageFolderDepth } from '@tarry/client';
import type { StorageFile, StorageFolder } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useChat, useStorage } from '@/data/hooks';
import { usePorts } from '@/data/provider';
import type { ChatAttachment, OutgoingAttachment, Result } from '@/data/ports';
import { formatDateShort } from '@/lib/format';
import { pickDocument, pickImage, takePhoto, formatBytes } from '@/native/filePicker';
import { listReceivedFiles, shareReceivedFile } from '@/native/fileTransfer';
import { haptic } from '@/native/haptics';
import { attachmentIcon, confirmPhoneDownload, onThisPhone, useAttachmentFile } from '@/native/openAttachment';
import { useTheme } from '@/theme';
import { useDogClearance } from '@/state/app';
import { AppText, EmptyState, Icon, IconButton, ListRow, PressableScale, Separator } from '@/ui/primitives';
import { Sheet, afterSheetsClose } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { FilePreview, type PreviewTarget } from './FilePreview';
import { NameSheet } from './NameSheet';
import { previewKind } from './previewKind';
import { waitForRestore } from './restoreWait';
import { StorageRow } from './StorageRow';
import { MEMO_FILES_ID, childFolders, filesIn, folderPath, folderTree, itemCount, memoAttachments, transferPrefix, type MemoFile, type Place } from './storageTree';
import { canDeleteAttachment } from '@/features/chat/MessageActions';

type Overlay =
  | { kind: 'add' }
  | { kind: 'help' }
  | { kind: 'newFolder' }
  | { kind: 'fileMenu'; file: StorageFile }
  | { kind: 'folderMenu'; folder: StorageFolder }
  | { kind: 'renameFile'; file: StorageFile }
  | { kind: 'renameFolder'; folder: StorageFolder }
  | { kind: 'move'; file: StorageFile }
  | { kind: 'memoMenu'; item: MemoFile }
  | { kind: 'memoMove'; item: MemoFile };

type Row =
  | { key: string; type: 'pending'; id: number; name: string; size: number | null }
  | { key: string; type: 'memoFolder'; count: number }
  | { key: string; type: 'folder'; folder: StorageFolder; count: number }
  | { key: string; type: 'file'; file: StorageFile }
  | { key: string; type: 'memoFile'; item: MemoFile };

interface Pending {
  id: number;
  name: string;
  size: number | null;
  folderId: string | null;
}

let pendingSeq = 0;

/** Copies already on this phone, by the first 8 characters of their transfer id. Read once per list change. */
function useLocalCopies(dep: unknown): ReadonlyMap<string, string> {
  return useMemo(() => {
    const map = new Map<string, string>();
    try {
      for (const f of listReceivedFiles()) {
        const m = /\/([0-9a-f]{8})-[^/]*$/.exec(f.uri);
        if (m?.[1]) map.set(m[1], f.uri);
      }
    } catch {
      // no readable folder (or no file system, as in sample mode): file-type icons are shown instead
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dep]);
}

/**
 * 저장소: the file drawer of the 보관소. Folders (3 levels) and files in one scrolling list, plus the built-in
 * folder with memo attachments that are not filed yet (open, move or delete; deleting takes the file out of its note). A row only names a relay transfer (kept 48 hours),
 * and the phone keeps its own copy.
 */
export function StorageView({ conversationId, active = true }: { conversationId: string; active?: boolean }) {
  const t = useTheme();
  const dogClearance = useDogClearance();
  const tr = useTr();
  const toast = useToast();
  const storage = useStorage();
  const chatPort = usePorts().chat;
  const storageStore = usePorts().storage.state;
  const { messages, deleteAttachment } = useChat(conversationId);
  const locate = useAttachmentFile();
  const { folders, files } = storage;

  const [place, setPlace] = useState<Place>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  // the file being fetched for its preview (transfer id): its row shows a spinner, and a second tap waits
  const [opening, setOpening] = useState<string | null>(null);

  // files whose restore request is out and waiting on another device: the row shows a spinner, and a second tap sends nothing
  const [restoring, setRestoring] = useState<ReadonlySet<string>>(new Set());
  const restoringRef = useRef(new Set<string>());
  const waits = useRef(new Set<() => void>());
  useEffect(() => {
    const live = waits.current;
    return () => {
      for (const cancel of live) cancel();
      live.clear();
    };
  }, []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const memoFiles = useMemo(() => memoAttachments(messages, new Set(files.map((f) => f.transfer_id))), [messages, files]);
  const inMemo = place === MEMO_FILES_ID;
  const copies = useLocalCopies(files);

  // a folder that vanished (deleted on another device) leaves the user at the top
  useEffect(() => {
    if (place !== null && !inMemo && !storage.loading && !folders.some((f) => f.id === place)) setPlace(null);
  }, [place, inMemo, folders, storage.loading]);

  // moving the last file out of the built-in folder hides it, so leave it rather than sit in a vanished place
  useEffect(() => {
    if (inMemo && memoFiles.length === 0) setPlace(null);
  }, [inMemo, memoFiles.length]);

  const path = useMemo(() => (inMemo ? [] : folderPath(folders, place)), [folders, place, inMemo]);
  const goUp = useCallback(() => setPlace(inMemo ? null : (path[path.length - 1]?.parent_id ?? null)), [inMemo, path]);

  // selection mode: several rows picked to be deleted together (keys of the rows, see `rows`)
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const endSelecting = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
  }, []);
  // leaving the screen or the folder ends it
  useEffect(() => {
    endSelecting();
  }, [active, place, endSelecting]);

  // the hardware back button ends selecting, then leaves a folder, before it leaves the screen
  useEffect(() => {
    if (!active || (place === null && !selecting)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selecting) endSelecting();
      else goUp();
      return true;
    });
    return () => sub.remove();
  }, [active, place, goUp, selecting, endSelecting]);

  const depth = inMemo ? 0 : storageFolderDepth(folders, place);
  const atMaxDepth = depth >= STORAGE_MAX_DEPTH;

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (inMemo) {
      for (const item of memoFiles) out.push({ key: `m:${item.attachment.id}`, type: 'memoFile', item });
      return out;
    }
    for (const p of pending) if (p.folderId === place) out.push({ key: `p:${p.id}`, type: 'pending', id: p.id, name: p.name, size: p.size });
    if (place === null && memoFiles.length > 0) out.push({ key: MEMO_FILES_ID, type: 'memoFolder', count: memoFiles.length });
    for (const folder of childFolders(folders, place)) out.push({ key: folder.id, type: 'folder', folder, count: itemCount(folders, files, folder.id) });
    for (const file of filesIn(files, place)) out.push({ key: file.id, type: 'file', file });
    return out;
  }, [inMemo, memoFiles, pending, folders, files, place]);
  // the built-in folder and uploads in progress do not make storage "not empty"
  const hasContent = rows.some((r) => r.type === 'folder' || r.type === 'file' || r.type === 'memoFile' || r.type === 'pending');

  // what selecting can pick: folders, storage files and memo files that may be deleted (not uploads in progress, not the built-in folder)
  const selectableRows = useMemo(
    () => rows.filter((r) => r.type === 'folder' || r.type === 'file' || (r.type === 'memoFile' && canDeleteAttachment(r.item.message, r.item.attachment))),
    [rows],
  );
  const selectableKeys = useMemo(() => new Set(selectableRows.map((r) => r.key)), [selectableRows]);
  // picked rows that are gone (deleted on another device) drop out
  const picked = useMemo(() => selectableRows.filter((r) => selected.has(r.key)), [selectableRows, selected]);
  const allPicked = selectableRows.length > 0 && picked.length === selectableRows.length;
  useEffect(() => {
    if (!selecting) return;
    if (selectableKeys.size === 0) endSelecting();
    else if ([...selected].some((k) => !selectableKeys.has(k))) setSelected(new Set([...selected].filter((k) => selectableKeys.has(k))));
  }, [selecting, selected, selectableKeys, endSelecting]);

  const toggle = (key: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const toggleAll = () => setSelected(allPicked ? new Set() : new Set(selectableKeys));

  const runDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    let done = 0;
    let failed = 0;
    let firstError = '';
    try {
      for (const r of picked) {
        const res =
          r.type === 'folder' ? await storage.deleteFolder(r.folder.id)
          : r.type === 'file' ? await storage.deleteFile(r.file.id)
          : r.type === 'memoFile' ? await deleteAttachment(r.item.message.id, r.item.attachment.id)
          : null;
        if (!res) continue;
        if (res.ok) done += 1;
        else {
          failed += 1;
          if (!firstError) firstError = res.error;
        }
      }
    } finally {
      if (mounted.current) setDeleting(false);
    }
    if (!mounted.current) return;
    endSelecting();
    if (done > 0) haptic.light();
    if (failed === 0) toast.show({ message: tr('storage.selectDeleted', { count: done }), tone: 'success' });
    else if (done === 0) toast.show({ message: firstError, tone: 'danger' });
    else toast.show({ message: tr('storage.selectDeletedSome', { count: done, failed }), tone: 'danger' });
  };

  const confirmDeleteSelected = () => {
    if (picked.length === 0 || deleting) return;
    const parts: string[] = [];
    if (picked.some((r) => r.type === 'file')) parts.push(tr('storage.selectDeleteFiles'));
    if (picked.some((r) => r.type === 'folder')) parts.push(tr('storage.selectDeleteFolders'));
    if (picked.some((r) => r.type === 'memoFile')) parts.push(tr('storage.selectDeleteMemo'));
    Alert.alert(tr(picked.length === 1 ? 'storage.selectDeleteTitleOne' : 'storage.selectDeleteTitle', { count: picked.length }), parts.join(' '), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('common.delete'), style: 'destructive', onPress: () => void runDelete() },
    ]);
  };

  // ---- results ----------------------------------------------------------------------------------------------------

  /** Commit feedback: one light tap on success, the message on failure. Returns whether it worked. */
  const settle = (res: Result<unknown>): boolean => {
    if (res.ok) {
      haptic.light();
      return true;
    }
    toast.show({ message: res.error, tone: 'danger' });
    return false;
  };

  // ---- opening ----------------------------------------------------------------------------------------------------

  const toAttachment = (file: StorageFile): ChatAttachment => ({
    id: file.transfer_id,
    name: file.file_name,
    mimeType: file.mime_type,
    size: file.size,
    kind: file.mime_type?.startsWith('image/') ? 'image' : 'file',
    uri: null,
    transfer: 'ready',
  });
  /**
   * A picture, PDF, Markdown or text file opens as a preview, from the copy on this phone when there is one. Anything
   * else (an installer, an archive, an office document) is meant for the PC: it is fetched only when the user
   * confirms they want it on this phone, and then handed to the share sheet. Without a relay (sample data) nothing
   * can be fetched, so the phone only says to look at it on the PC.
   */
  const openAttachment = async (a: ChatAttachment, entry?: StorageFile, confirmed = false) => {
    const kind = previewKind(a.name, a.mimeType);
    if (!kind && !locate) {
      toast.show({ message: tr('storage.pcOnly') });
      return;
    }
    if (!locate || opening) return;
    if (entry && restoringRef.current.has(entry.id)) return;
    if (!kind && !confirmed && !onThisPhone(a)) {
      if (!(await confirmPhoneDownload(a.name, tr))) return;
      if (!mounted.current) return;
    }
    setOpening(a.id);
    let expired = false;
    try {
      // a storage entry whose relay copy is gone is asked back from the other devices; memo attachments keep the expired toast
      const uri = await (entry ? locate(a, { onExpired: () => void (expired = true) }) : locate(a));
      if (uri && kind) setPreview({ uri, name: a.name, kind });
      else if (uri) await shareReceivedFile(uri);
    } finally {
      setOpening(null);
    }
    if (expired && entry) await restoreAndOpen(entry);
  };

  const setRestoringId = (id: string, on: boolean) => {
    if (on) restoringRef.current.add(id);
    else restoringRef.current.delete(id);
    if (mounted.current) setRestoring(new Set(restoringRef.current));
  };

  /** Asks the other devices for the file, waits a little for the row to point at the new transfer, then opens it. */
  const restoreAndOpen = async (entry: StorageFile) => {
    if (restoringRef.current.has(entry.id)) return;
    setRestoringId(entry.id, true);
    let newTransferId: string | null = null;
    try {
      const res = await storage.requestRestore(entry.id);
      if (!mounted.current) return;
      if (!res.ok) {
        toast.show({ message: res.error, tone: 'danger' });
        return;
      }
      toast.show({ message: tr('storage.restoreAsked') });
      const wait = waitForRestore(storageStore, entry.id, entry.transfer_id);
      waits.current.add(wait.cancel);
      try {
        newTransferId = await wait.result;
      } finally {
        waits.current.delete(wait.cancel);
      }
      if (!mounted.current) return;
      if (!newTransferId) toast.show({ message: tr('storage.restoreLater') });
    } finally {
      setRestoringId(entry.id, false);
    }
    if (newTransferId) await openAttachment(toAttachment({ ...entry, transfer_id: newTransferId }), entry, true);
  };

  // iOS shows nothing new while a sheet is still leaving, and something presented under a leaving menu took the
  // whole screen with it (touches went nowhere). What a menu row starts therefore waits until the menu is gone.
  const afterMenu = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (overlay !== null || !afterMenu.current) return;
    const run = afterMenu.current;
    afterMenu.current = null;
    let cancel = () => {};
    const id = setTimeout(() => {
      cancel = afterSheetsClose(run);
    }, 0);
    return () => {
      clearTimeout(id);
      cancel();
    };
  }, [overlay]);
  const openFromMenu = (a: ChatAttachment, entry?: StorageFile) => {
    afterMenu.current = () => void openAttachment(a, entry);
    setOverlay(null);
  };

  // ---- adding -----------------------------------------------------------------------------------------------------

  // one controller per upload in progress, so the "x" on a row stops just that upload
  const uploads = useRef(new Map<number, AbortController>());
  const startUpload = async (file: OutgoingAttachment) => {
    const id = ++pendingSeq;
    const controller = new AbortController();
    uploads.current.set(id, controller);
    setPending((l) => [...l, { id, name: file.name, size: file.size, folderId: place }]);
    const res = await storage.upload(file, place, { signal: controller.signal });
    uploads.current.delete(id);
    setPending((l) => l.filter((p) => p.id !== id));
    // a cancel is not a failure: whatever the port answered, stay silent
    if (controller.signal.aborted) return;
    settle(res);
  };
  const cancelUpload = (id: number) => {
    uploads.current.get(id)?.abort();
    setPending((l) => l.filter((p) => p.id !== id));
  };

  const pick = async (fn: typeof pickImage) => {
    setOverlay(null);
    // Let the sheet close before the system picker presents (iOS modal stacking).
    await new Promise((r) => setTimeout(r, 260));
    const res = await fn();
    if (!res.ok) return toast.show({ message: res.error, tone: 'warning' });
    if (res.value) void startUpload(res.value);
  };

  // ---- file and folder actions ------------------------------------------------------------------------------------

  const afterAction = async (res: Promise<Result<unknown>>) => {
    settle(await res);
  };

  const moveTo = async (file: StorageFile, folderId: string | null) => {
    setOverlay(null);
    if (file.folder_id === folderId) return;
    if (settle(await storage.moveFile(file.id, folderId))) toast.show({ message: tr('storage.movedToast', { name: file.file_name }), tone: 'success' });
  };

  const moveMemoTo = async (item: MemoFile, folderId: string | null) => {
    setOverlay(null);
    const a = item.attachment;
    // The file has to leave its memo, or deleting the drawer entry would keep the server copy for the memo. A message
    // that cannot be changed is only filed. Size or type may be unknown; the storage row then simply shows less.
    const res = canDeleteAttachment(item.message, a)
      ? await chatPort.hideAttachment(item.message.id, a, folderId)
      : await storage.addExisting({ transferId: a.id, name: a.name, mimeType: a.mimeType, size: a.size ?? 0 }, folderId);
    if (settle(res)) toast.show({ message: tr('storage.movedToast', { name: a.name }), tone: 'success' });
  };

  /** A memo file has no storage entry: deleting it takes the file out of its note (and off the relay), like in the memo tab. */
  const confirmDeleteMemo = (item: MemoFile) => {
    setOverlay(null);
    Alert.alert(tr('storage.deleteMemoFileTitle'), tr('storage.deleteMemoFileBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: () =>
          void deleteAttachment(item.message.id, item.attachment.id).then((res) => {
            if (settle(res)) toast.show({ message: tr('storage.deletedToast', { name: item.attachment.name }), tone: 'success' });
          }),
      },
    ]);
  };

  const confirmDeleteFile = (file: StorageFile) => {
    setOverlay(null);
    Alert.alert(tr('storage.deleteFileTitle'), tr('storage.deleteFileBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('common.delete'), style: 'destructive', onPress: () => void afterAction(storage.deleteFile(file.id)) },
    ]);
  };

  const confirmDeleteFolder = (folder: StorageFolder) => {
    setOverlay(null);
    Alert.alert(tr('storage.deleteFolderTitle', { name: folder.name }), tr('storage.deleteFolderBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('common.delete'), style: 'destructive', onPress: () => void afterAction(storage.deleteFolder(folder.id)) },
    ]);
  };

  // ---- rendering --------------------------------------------------------------------------------------------------

  const countLabel = (n: number) => tr(n === 1 ? 'storage.itemCountOne' : 'storage.itemCount', { count: n });
  const fileMeta = (size: number | null, at: string) => [size == null ? '' : formatBytes(size), formatDateShort(at)].filter(Boolean).join(' · ');
  const thumbOf = (transferId: string, mime: string | null, name: string, known?: string | null) =>
    attachmentIcon(mime, name) === 'image-outline' ? (known ?? copies.get(transferPrefix(transferId)) ?? null) : null;

  const renderRow = ({ item }: { item: Row }) => {
    switch (item.type) {
      case 'pending':
        return <StorageRow icon="cloud-upload-outline" busy title={item.name} subtitle={tr('storage.uploading')} testID="storage-pending" cancelLabel={tr('storage.cancelUpload', { name: item.name })} onCancel={() => cancelUpload(item.id)} selecting={selecting} />;
      case 'memoFolder':
        return <StorageRow testID="storage-memo-folder" icon="pin" title={tr('storage.memoFiles')} subtitle={countLabel(item.count)} chevron onPress={() => setPlace(MEMO_FILES_ID)} selecting={selecting} />;
      case 'folder':
        return (
          <StorageRow
            testID={`storage-folder-${item.folder.id}`}
            icon="folder-outline"
            title={item.folder.name}
            subtitle={countLabel(item.count)}
            chevron
            onPress={() => setPlace(item.folder.id)}
            onLongPress={() => setOverlay({ kind: 'folderMenu', folder: item.folder })}
            menuLabel={tr('storage.more', { name: item.folder.name })}
            onMenu={() => setOverlay({ kind: 'folderMenu', folder: item.folder })}
            selecting={selecting}
            selected={selected.has(item.key)}
            onToggle={() => toggle(item.key)}
          />
        );
      case 'file': {
        const f = item.file;
        return (
          <StorageRow
            testID={`storage-file-${f.id}`}
            icon={attachmentIcon(f.mime_type, f.file_name)}
            thumbUri={thumbOf(f.transfer_id, f.mime_type, f.file_name)}
            title={f.file_name}
            subtitle={fileMeta(f.size, f.created_at)}
            busy={opening === f.transfer_id || restoring.has(f.id)}
            onPress={() => void openAttachment(toAttachment(f), f)}
            onLongPress={() => setOverlay({ kind: 'fileMenu', file: f })}
            menuLabel={tr('storage.more', { name: f.file_name })}
            onMenu={() => setOverlay({ kind: 'fileMenu', file: f })}
            selecting={selecting}
            selected={selected.has(item.key)}
            onToggle={() => toggle(item.key)}
          />
        );
      }
      case 'memoFile': {
        const a = item.item.attachment;
        return (
          <StorageRow
            testID={`storage-memo-file-${a.id}`}
            icon={attachmentIcon(a.mimeType, a.name)}
            thumbUri={thumbOf(a.id, a.mimeType, a.name, a.uri)}
            title={a.name}
            subtitle={fileMeta(a.size, item.item.createdAt)}
            busy={opening === a.id}
            onPress={() => void openAttachment(a)}
            onLongPress={() => setOverlay({ kind: 'memoMenu', item: item.item })}
            menuLabel={tr('storage.more', { name: a.name })}
            onMenu={() => setOverlay({ kind: 'memoMenu', item: item.item })}
            selecting={selecting}
            selected={selected.has(item.key)}
            onToggle={selectableKeys.has(item.key) ? () => toggle(item.key) : undefined}
          />
        );
      }
    }
  };

  const tree = overlay?.kind === 'move' || overlay?.kind === 'memoMove' ? folderTree(folders) : [];

  return (
    <View style={{ flex: 1 }} testID="storage-view">
      {selecting ? (
        <View style={[styles.pathRow, { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xs }]}>
          <PressableScale testID="storage-select-cancel" accessibilityRole="button" accessibilityLabel={tr('common.cancel')} hitSlop={8} onPress={endSelecting} scaleTo={0.96} style={styles.textButton}>
            <AppText variant="label" tone="muted">
              {tr('common.cancel')}
            </AppText>
          </PressableScale>
          <AppText variant="label" weight="semibold" numberOfLines={1} testID="storage-select-count" style={{ flex: 1, textAlign: 'center' }}>
            {tr('storage.selectedCount', { count: picked.length })}
          </AppText>
          <PressableScale testID="storage-select-all" accessibilityRole="button" accessibilityLabel={allPicked ? tr('storage.selectNone') : tr('storage.selectAll')} hitSlop={8} onPress={toggleAll} scaleTo={0.96} style={styles.textButton}>
            <AppText variant="label" tone="primary" weight="semibold">
              {allPicked ? tr('storage.selectNone') : tr('storage.selectAll')}
            </AppText>
          </PressableScale>
          <IconButton name="trash-outline" label={tr('storage.selectDelete')} color={t.tones.danger.solid} disabled={picked.length === 0 || deleting} onPress={confirmDeleteSelected} testID="storage-select-delete" />
        </View>
      ) : (
      <View style={[styles.pathRow, { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xs }]}>
        {place !== null ? <IconButton name="chevron-back" label={tr('storage.up')} onPress={goUp} testID="storage-up" /> : null}
        <View style={styles.path}>
          <PathPart label={tr('storage.root')} current={place === null} first onPress={() => setPlace(null)} testID="storage-path-root" />
          {inMemo ? (
            <PathPart label={tr('storage.memoFiles')} current />
          ) : (
            path.map((f, i) => <PathPart key={f.id} label={f.name} current={i === path.length - 1} onPress={() => setPlace(f.id)} testID={`storage-path-${f.id}`} />)
          )}
        </View>
        {selectableRows.length > 0 ? (
          <PressableScale testID="storage-select" accessibilityRole="button" accessibilityLabel={tr('storage.select')} hitSlop={8} onPress={() => setSelecting(true)} scaleTo={0.96} style={styles.textButton}>
            <AppText variant="label" tone="primary" weight="semibold">
              {tr('storage.select')}
            </AppText>
          </PressableScale>
        ) : null}
        <IconButton name="help" label={tr('storage.help')} tone="filled" size={18} onPress={() => setOverlay({ kind: 'help' })} testID="storage-help" />
        {inMemo ? null : <IconButton name="add" label={tr('storage.add')} tone="filled" onPress={() => setOverlay({ kind: 'add' })} testID="storage-add" />}
      </View>

      )}

      <FlatList
        testID="storage-list"
        data={rows}
        keyExtractor={(r) => r.key}
        renderItem={renderRow}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: t.spacing.xl + dogClearance }}
        ListHeaderComponent={
          rows.length > 0 ? (
            <>
              {inMemo ? (
                <AppText variant="caption" tone="muted" testID="storage-memo-hint" style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
                  {tr('storage.memoFilesHint')}
                </AppText>
              ) : null}
              <Separator />
            </>
          ) : undefined
        }
        ListFooterComponent={
          hasContent ? undefined : (
            <EmptyState
              icon="folder-open-outline"
              title={place === null ? tr('storage.emptyTitle') : tr('storage.emptyFolderTitle')}
              description={place === null ? tr('storage.emptyHint') : tr('storage.emptyFolderHint')}
            />
          )
        }
      />

      <Sheet visible={overlay?.kind === 'add'} onClose={() => setOverlay(null)} title={tr('storage.addTitle')} testID="storage-add-sheet">
        {atMaxDepth ? (
          <View testID="storage-add-folder" accessible accessibilityRole="button" accessibilityState={{ disabled: true }} style={{ opacity: 0.45 }}>
            <ListRow icon="folder-outline" title={tr('storage.newFolder')} subtitle={tr('storage.folderDepthLimit')} right={<View />} />
          </View>
        ) : (
          <ListRow icon="folder-outline" title={tr('storage.newFolder')} onPress={() => setOverlay({ kind: 'newFolder' })} testID="storage-add-folder" />
        )}
        <Separator />
        <ListRow icon="images-outline" title={tr('chat.photoLibrary')} onPress={() => void pick(pickImage)} testID="storage-add-photo" />
        <Separator />
        <ListRow icon="camera-outline" title={tr('chat.takePhoto')} onPress={() => void pick(takePhoto)} testID="storage-add-camera" />
        <Separator />
        <ListRow icon="document-outline" title={tr('chat.chooseFile')} subtitle={tr('chat.maxSize')} onPress={() => void pick(pickDocument)} testID="storage-add-file" />
      </Sheet>

      <Sheet visible={overlay?.kind === 'help'} onClose={() => setOverlay(null)} title={tr('storage.helpTitle')} testID="storage-help-sheet">
        <View style={{ gap: t.spacing.md, paddingHorizontal: t.spacing.xs, paddingBottom: t.spacing.lg }}>
          {(['helpLine1', 'helpLine2'] as const).map((k) => (
            <AppText key={k} variant="body" tone="muted">
              {tr(`storage.${k}`)}
            </AppText>
          ))}
        </View>
      </Sheet>

      <Sheet visible={overlay?.kind === 'fileMenu'} onClose={() => setOverlay(null)} title={overlay?.kind === 'fileMenu' ? overlay.file.file_name : undefined} testID="storage-file-menu">
        {overlay?.kind === 'fileMenu' ? (
          <>
            <ListRow
              icon="open-outline"
              title={tr('common.open')}
              onPress={() => openFromMenu(toAttachment(overlay.file), overlay.file)}
              testID="storage-file-open"
            />
            <Separator />
            <ListRow icon="folder-open-outline" title={tr('storage.moveTo')} onPress={() => setOverlay({ kind: 'move', file: overlay.file })} testID="storage-file-move" />
            <Separator />
            <ListRow icon="create-outline" title={tr('storage.rename')} onPress={() => setOverlay({ kind: 'renameFile', file: overlay.file })} testID="storage-file-rename" />
            <Separator />
            <ListRow icon="trash-outline" title={tr('common.delete')} tone="danger" onPress={() => confirmDeleteFile(overlay.file)} testID="storage-file-delete" />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={overlay?.kind === 'memoMenu'} onClose={() => setOverlay(null)} title={overlay?.kind === 'memoMenu' ? overlay.item.attachment.name : undefined} testID="storage-memo-menu">
        {overlay?.kind === 'memoMenu' ? (
          <>
            <ListRow
              icon="open-outline"
              title={tr('common.open')}
              onPress={() => openFromMenu(overlay.item.attachment)}
              testID="storage-memo-open"
            />
            <Separator />
            <ListRow icon="folder-open-outline" title={tr('storage.moveTo')} onPress={() => setOverlay({ kind: 'memoMove', item: overlay.item })} testID="storage-memo-move" />
            {canDeleteAttachment(overlay.item.message, overlay.item.attachment) ? (
              <>
                <Separator />
                <ListRow icon="trash-outline" title={tr('common.delete')} tone="danger" onPress={() => confirmDeleteMemo(overlay.item)} testID="storage-memo-delete" />
              </>
            ) : null}
          </>
        ) : null}
      </Sheet>

      <Sheet visible={overlay?.kind === 'folderMenu'} onClose={() => setOverlay(null)} title={overlay?.kind === 'folderMenu' ? overlay.folder.name : undefined} testID="storage-folder-menu">
        {overlay?.kind === 'folderMenu' ? (
          <>
            <ListRow icon="create-outline" title={tr('storage.rename')} onPress={() => setOverlay({ kind: 'renameFolder', folder: overlay.folder })} testID="storage-folder-rename" />
            <Separator />
            <ListRow icon="trash-outline" title={tr('common.delete')} tone="danger" onPress={() => confirmDeleteFolder(overlay.folder)} testID="storage-folder-delete" />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={overlay?.kind === 'move'} onClose={() => setOverlay(null)} title={tr('storage.moveTitle')} testID="storage-move-sheet">
        {overlay?.kind === 'move' ? (
          <>
            <MoveTarget label={tr('storage.moveRoot')} depth={0} icon="home-outline" current={overlay.file.folder_id === null} testID="storage-move-root" onPress={() => void moveTo(overlay.file, null)} />
            {tree.map(({ folder, depth: d }) => (
              <MoveTarget key={folder.id} label={folder.name} depth={d} icon="folder-outline" current={overlay.file.folder_id === folder.id} testID={`storage-move-${folder.id}`} onPress={() => void moveTo(overlay.file, folder.id)} />
            ))}
          </>
        ) : null}
      </Sheet>

      <Sheet visible={overlay?.kind === 'memoMove'} onClose={() => setOverlay(null)} title={tr('storage.moveTitle')} testID="storage-memo-move-sheet">
        {overlay?.kind === 'memoMove' ? (
          <>
            <MoveTarget label={tr('storage.moveRoot')} depth={0} icon="home-outline" current={false} testID="storage-move-root" onPress={() => void moveMemoTo(overlay.item, null)} />
            {tree.map(({ folder, depth: d }) => (
              <MoveTarget key={folder.id} label={folder.name} depth={d} icon="folder-outline" current={false} testID={`storage-move-${folder.id}`} onPress={() => void moveMemoTo(overlay.item, folder.id)} />
            ))}
          </>
        ) : null}
      </Sheet>

      <NameSheet
        visible={overlay?.kind === 'newFolder'}
        title={tr('storage.newFolderTitle')}
        label={tr('storage.folderName')}
        initial=""
        submitLabel={tr('storage.create')}
        onSubmit={async (name) => {
          const res = await storage.createFolder(name, place);
          if (res.ok) {
            setOverlay(null);
            haptic.light();
          }
          return res;
        }}
        onClose={() => setOverlay(null)}
        testID="storage-name-sheet"
      />
      <NameSheet
        visible={overlay?.kind === 'renameFolder' || overlay?.kind === 'renameFile'}
        title={overlay?.kind === 'renameFile' ? tr('storage.renameFileTitle') : tr('storage.renameFolderTitle')}
        label={overlay?.kind === 'renameFile' ? tr('storage.fileName') : tr('storage.folderName')}
        initial={overlay?.kind === 'renameFile' ? overlay.file.file_name : overlay?.kind === 'renameFolder' ? overlay.folder.name : ''}
        submitLabel={tr('common.save')}
        onSubmit={async (name) => {
          if (overlay?.kind !== 'renameFile' && overlay?.kind !== 'renameFolder') return { ok: true, value: undefined };
          const res = overlay.kind === 'renameFile' ? await storage.renameFile(overlay.file.id, name) : await storage.renameFolder(overlay.folder.id, name);
          if (res.ok) {
            setOverlay(null);
            haptic.light();
          }
          return res;
        }}
        onClose={() => setOverlay(null)}
        testID="storage-rename-sheet"
      />
      <FilePreview target={preview} onClose={() => setPreview(null)} />
    </View>
  );
}

function PathPart({ label, current, first = false, onPress, testID }: { label: string; current: boolean; first?: boolean; onPress?: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <View style={styles.part}>
      {first ? null : <Icon name="chevron-forward" size={14} color={t.colors.textMuted} />}
      {current || !onPress ? (
        <AppText variant="label" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }} accessibilityRole="header">
          {label}
        </AppText>
      ) : (
        <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={label} hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }} onPress={onPress} scaleTo={0.96} style={{ flexShrink: 1 }}>
          <AppText variant="label" tone="muted" numberOfLines={1}>
            {label}
          </AppText>
        </PressableScale>
      )}
    </View>
  );
}

function MoveTarget({ label, depth, icon, current, onPress, testID }: { label: string; depth: number; icon: 'home-outline' | 'folder-outline'; current: boolean; onPress: () => void; testID: string }) {
  const t = useTheme();
  const tr = useTr();
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: current }} onPress={onPress} scaleTo={0.98} style={[styles.target, { paddingLeft: t.spacing.sm + Math.max(0, depth - 1) * 20 }]}>
      <Icon name={icon} size={20} color={t.colors.primary} />
      <AppText variant="body" weight="medium" numberOfLines={1} style={{ flex: 1 }}>
        {label}
      </AppText>
      {current ? <AppText variant="caption" tone="muted">{tr('storage.currentPlace')}</AppText> : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  textButton: { minHeight: 36, paddingHorizontal: 6, justifyContent: 'center' },
  pathRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48 },
  path: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 2 },
  part: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 2 },
  target: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingRight: 8 },
});
