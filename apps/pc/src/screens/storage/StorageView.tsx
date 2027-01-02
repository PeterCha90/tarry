import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { STORAGE_MAX_DEPTH, storageFolderDepth } from '@tarry/client';
import type { StorageFolder } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import type { MenuItem } from '../../components/Menu';
import { OverlayScrollbar } from '../../components/OverlayScrollbar';
import { Button, ConfirmDialog, EmptyState, IconButton, Modal, errMessage, useToast } from '../../components/ui';
import { useStorage } from '../../data/hooks';
import { formatBytes } from '../../lib/format';
import { INTERNAL_DRAG_TYPE, useFileDrop } from '../../lib/useFileDrop';
import { MAX_ATTACHMENT_BYTES } from '../chat/Composer';
import { MoveDialog, NameDialog } from './StorageDialogs';
import { FileTile, FolderTile, type DropHandlers, type TilePick } from './StorageTiles';
import { childFolders, filesIn, folderPath, itemCount, storageFileItem, type FileItem, type StorageLocation } from './storageLogic';

type Dialog =
  | { kind: 'help' }
  | { kind: 'newFolder' }
  | { kind: 'renameFolder'; folder: StorageFolder }
  | { kind: 'deleteFolder'; folder: StorageFolder }
  | { kind: 'renameFile'; item: FileItem }
  | { kind: 'moveFile'; item: FileItem }
  | { kind: 'deleteFile'; item: FileItem }
  | { kind: 'deleteSelected'; items: Picked[] };

/** One thing picked in selection mode, and how it is deleted. */
type Picked = { key: string; name: string; kind: 'folder' | 'file'; remove: () => Promise<void> };

interface Upload {
  id: number;
  name: string;
  size: number;
  sent: number;
  total: number;
  /** Stops this upload. */
  cancel: () => void;
}

const percentOf = (u: Upload): number => (u.total > 0 ? Math.min(100, Math.floor((u.sent / u.total) * 100)) : 0);

/**
 * The files pane of 저장소. Folders and files of one level as tiles, a breadcrumb to go back up, upload by button
 * or by dropping files on the pane. Bytes follow the chat attachment rules (see storageLogic).
 */
export function StorageView({
  location,
  onLocation,
  onShowChat,
  hidden = false,
}: {
  /** A folder id that exists, or null for the top level. */
  location: StorageLocation;
  onLocation: (to: StorageLocation) => void;
  /** Set on the personal folder's file list: the way back to its chat. */
  onShowChat?: () => void;
  hidden?: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const store = useStorage();
  const { folders, files, fetching } = store;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const uploadId = useRef(0);
  const closeDialog = useCallback(() => setDialog(null), []);
  const folderId = location;
  const path = useMemo(() => folderPath(folders, folderId), [folders, folderId]);
  const tooDeep = storageFolderDepth(folders, folderId) >= STORAGE_MAX_DEPTH;

  const subfolders = useMemo(() => childFolders(folders, folderId), [folders, folderId]);
  const items = useMemo(() => filesIn(files, folderId).map(storageFileItem), [files, folderId]);
  const empty = subfolders.length === 0 && items.length === 0;

  // Selection mode: tiles are picked instead of opened, and what is picked is deleted in one go. Everything that
  // has a 삭제 of its own can be picked: folders and files.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const pickable = useMemo<Picked[]>(
    () => [
      ...subfolders.map((f): Picked => ({ key: `d:${f.id}`, name: f.name, kind: 'folder', remove: () => store.deleteFolder(f.id) })),
      ...items.map((it): Picked => ({ key: it.key, name: it.name, kind: 'file', remove: () => store.deleteFile(it.entry.id) })),
    ],
    [subfolders, items, store],
  );
  // what is picked and still here (another device may have deleted some of it meanwhile)
  const chosen = useMemo(() => pickable.filter((p) => picked.has(p.key)), [pickable, picked]);
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;
  const stopPicking = useCallback(() => {
    setPicking(false);
    setPicked(new Set());
  }, []);
  const togglePick = (key: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const pickOf = (key: string): TilePick | undefined => (picking ? { selected: pickable.some((p) => p.key === key) ? picked.has(key) : undefined, onToggle: () => togglePick(key) } : undefined);
  // a selection belongs to the level it was made in, and ends when the pane is put away
  useEffect(() => stopPicking(), [folderId, hidden, stopPicking]);
  // nothing left to pick (the level emptied): the mode has no use any more
  useEffect(() => {
    if (picking && pickable.length === 0) stopPicking();
  }, [picking, pickable.length, stopPicking]);
  // Escape leaves the mode, unless a dialog is open (it closes that first)
  useEffect(() => {
    if (!picking || dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopPicking();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking, dialog, stopPicking]);

  /** Deletes what is picked, one after another, and says how it went. Throws only when nothing could be deleted. */
  async function deleteChosen(list: Picked[]) {
    let done = 0;
    let firstError: unknown = null;
    for (const p of list) {
      try {
        await p.remove();
        done++;
      } catch (e) {
        firstError ??= e;
      }
    }
    const failed = list.length - done;
    if (done === 0 && firstError) throw firstError;
    stopPicking();
    if (failed > 0) toast.show(t('storage.selectDeletedSome', { count: done, failed }), 'danger');
    else toast.show(t('storage.selectDeleted', { count: done }));
  }

  async function uploadFiles(list: File[]) {
    const target = folderId;
    for (const f of list) {
      if (f.size > MAX_ATTACHMENT_BYTES) {
        toast.show(t('composer.tooLarge', { name: f.name }), 'danger');
        continue;
      }
      const id = ++uploadId.current;
      const abort = new AbortController();
      setUploads((cur) => [...cur, { id, name: f.name, size: f.size, sent: 0, total: f.size, cancel: () => abort.abort() }]);
      try {
        await store.upload(f, target, (p) => setUploads((cur) => cur.map((u) => (u.id === id ? { ...u, sent: p.sent, total: p.total } : u))), abort.signal);
      } catch (e) {
        // a cancelled upload rejects too, but the user asked for that
        if (!abort.signal.aborted) {
          toast.show(t('storage.uploadFailed', { name: f.name, error: errMessage(e) }), 'danger');
        }
      } finally {
        setUploads((cur) => cur.filter((u) => u.id !== id));
      }
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  const dragging = useFileDrop(rootRef, (fs) => void uploadFiles(fs), !picking);

  // Internal drag and drop. The dragged item is kept in a ref because dragover cannot read dataTransfer data.
  const [drag, setDrag] = useState<FileItem | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const dragRef = useRef<FileItem | null>(null);
  const isInternal = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(INTERNAL_DRAG_TYPE);
  const endDrag = () => {
    dragRef.current = null;
    setDrag(null);
    setOverKey(null);
  };
  const canDropOn = (item: FileItem, target: string | null) => item.entry.folder_id !== target;

  async function moveItem(item: FileItem, to: string | null) {
    await store.moveFile(item.entry.id, to);
    toast.show(t('storage.moved', { name: item.name }));
  }

  const dropHandlers = (key: string, target: string | null): DropHandlers => ({
    onDragOver: (e) => {
      const item = dragRef.current;
      if (!isInternal(e) || !item || !canDropOn(item, target)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      setOverKey(key);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverKey((k) => (k === key ? null : k));
    },
    onDrop: (e) => {
      if (!isInternal(e)) return;
      e.preventDefault();
      const item = dragRef.current;
      endDrag();
      if (!item || !canDropOn(item, target)) return;
      moveItem(item, target).catch((err) => toast.show(errMessage(err), 'danger'));
    },
  });
  const dragHandlers = (item: FileItem) => ({
    onDragStart: (e: React.DragEvent) => {
      dragRef.current = item;
      setDrag(item);
      if (e.dataTransfer) {
        e.dataTransfer.setData(INTERNAL_DRAG_TYPE, item.key);
        e.dataTransfer.effectAllowed = 'move';
      }
    },
    onDragEnd: endDrag,
  });

  const fileMenu = (item: FileItem) => (open: () => void, download: () => void): MenuItem[] => [
    { id: 'open', label: t('storage.menuOpen'), icon: 'external', onSelect: open },
    { id: 'download', label: t('storage.menuDownload'), icon: 'download', onSelect: download },
    { id: 'move', label: t('storage.menuMove'), icon: 'folder', onSelect: () => setDialog({ kind: 'moveFile', item }) },
    { id: 'rename', label: t('storage.menuRename'), icon: 'edit', onSelect: () => setDialog({ kind: 'renameFile', item }) },
    { id: 'delete', label: t('storage.menuDelete'), icon: 'trash', tone: 'danger', onSelect: () => setDialog({ kind: 'deleteFile', item }) },
  ];
  const folderMenu = (folder: StorageFolder): MenuItem[] => [
    { id: 'rename', label: t('storage.menuRename'), icon: 'edit', onSelect: () => setDialog({ kind: 'renameFolder', folder }) },
    { id: 'delete', label: t('storage.menuDelete'), icon: 'trash', tone: 'danger', onSelect: () => setDialog({ kind: 'deleteFolder', folder }) },
  ];

  const crumbs: { key: string; label: string; to: StorageLocation }[] = [
    { key: 'root', label: t('nav.storage'), to: null },
    ...path.map((f) => ({ key: f.id, label: f.name, to: f.id })),
  ];

  const d = dialog;
  return (
    <div className="storage" ref={rootRef} hidden={hidden}>
      <div className="storage-bar">
        {onShowChat && (
          <Button size="sm" icon="chat" className="storage-to-chat" data-focus="show-chat" onClick={onShowChat}>{t('storage.selfBack')}</Button>
        )}
        <nav className="storage-crumbs" aria-label={t('storage.breadcrumb')}>
          {/* at the top the page header already says where this is */}
          {crumbs.length > 1 && <ol>
            {crumbs.map((c, i) => {
              const last = i === crumbs.length - 1;
              return (
                <Fragment key={c.key}>
                  {i > 0 && <li className="crumb-sep" aria-hidden="true"><Icon name="chevron-right" size={13} /></li>}
                  <li className={overKey === `crumb:${c.key}` ? 'crumb-drop-over' : undefined} {...dropHandlers(`crumb:${c.key}`, c.to)}>
                    {last ? (
                      <span className="crumb crumb-current" aria-current="page">{c.label}</span>
                    ) : (
                      <button type="button" className="crumb" onClick={() => onLocation(c.to)}>{c.label}</button>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ol>}
        </nav>
        {picking ? (
          <div className="storage-actions" role="toolbar" aria-label={t('storage.select')}>
            <span className="storage-picked small" role="status">{t('storage.selectedCount', { count: chosen.length })}</span>
            <Button size="sm" onClick={() => setPicked(allPicked ? new Set() : new Set(pickable.map((p) => p.key)))}>{allPicked ? t('storage.selectNone') : t('storage.selectAll')}</Button>
            <Button size="sm" variant="danger" icon="trash" disabled={chosen.length === 0} onClick={() => setDialog({ kind: 'deleteSelected', items: chosen })}>{t('common.delete')}</Button>
            <Button size="sm" variant="ghost" onClick={stopPicking}>{t('common.cancel')}</Button>
          </div>
        ) : (
        <div className="storage-actions">
          <IconButton icon="help" size={16} className="storage-help" label={t('storage.help')} onClick={() => setDialog({ kind: 'help' })} />
          {pickable.length > 0 && <Button size="sm" icon="check" onClick={() => setPicking(true)}>{t('storage.select')}</Button>}
          <span title={tooDeep ? t('storage.folderTooDeep') : undefined}>
            <Button size="sm" icon="folder-plus" disabled={tooDeep} onClick={() => setDialog({ kind: 'newFolder' })}>{t('storage.newFolder')}</Button>
          </span>
          <Button size="sm" variant="primary" icon="upload" onClick={() => fileInput.current?.click()}>{t('storage.upload')}</Button>
          <input ref={fileInput} type="file" multiple hidden data-testid="storage-input" onChange={(e) => void uploadFiles(e.target.files ? Array.from(e.target.files) : [])} />
        </div>
        )}
      </div>

      {uploads.length > 0 && (
        <ul className="attach-list storage-uploads" aria-label={t('storage.uploads')}>
          {uploads.map((u) => (
            <li key={u.id} className="attach-chip" data-uploading>
              <Icon name="paperclip" size={13} /> {u.name} <span className="muted">{formatBytes(u.size)}</span>
              <span className="upload-bar" role="progressbar" aria-label={t('composer.uploadProgress', { name: u.name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentOf(u)}>
                <span className="upload-bar-fill" style={{ width: `${percentOf(u)}%` }} />
              </span>
              <span className="upload-pct small muted">{percentOf(u)}%</span>
              <button type="button" className="chip-x" aria-label={t('composer.cancelUpload', { name: u.name })} onClick={u.cancel}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="storage-body">
        <div ref={scrollRef} className="storage-scroll">
          {empty ? (
            <EmptyState
              icon="folder"
              title={folderId === null ? t('storage.emptyTitle') : t('storage.emptyFolderTitle')}
              hint={folderId === null ? t('storage.emptyHint') : t('storage.emptyFolderHint')}
            />
          ) : (
            <ul className="storage-grid" aria-label={t('storage.list')}>
              {subfolders.map((f) => (
                <FolderTile key={f.id} folder={f} count={itemCount(folders, files, f.id)} onOpen={() => onLocation(f.id)} menu={folderMenu(f)} drop={dropHandlers(f.id, f.id)} over={overKey === f.id} pick={pickOf(`d:${f.id}`)} />
              ))}
              {items.map((it) => (
                <FileTile key={it.key} item={it} menu={fileMenu(it)} drag={dragHandlers(it)} dragging={drag?.key === it.key} fetching={fetching.includes(it.entry.id)} pick={pickOf(it.key)} />
              ))}
            </ul>
          )}
        </div>
        <OverlayScrollbar scrollRef={scrollRef} />
      </div>

      {dragging && (
        <div className="drop-overlay" data-testid="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <Icon name="upload" size={22} />
            <span>{t('storage.dropHere')}</span>
          </div>
        </div>
      )}

      {d?.kind === 'newFolder' && (
        <NameDialog
          title={t('storage.newFolderTitle')}
          label={t('storage.folderNameLabel')}
          confirmLabel={t('storage.createFolder')}
          onSubmit={async (name) => void (await store.createFolder(name, folderId))}
          onClose={closeDialog}
        />
      )}
      {d?.kind === 'renameFolder' && (
        <NameDialog
          title={t('storage.renameFolderTitle')}
          label={t('storage.folderNameLabel')}
          initial={d.folder.name}
          confirmLabel={t('storage.rename')}
          onSubmit={(name) => store.renameFolder(d.folder.id, name)}
          onClose={closeDialog}
        />
      )}
      {d?.kind === 'renameFile' && (
        <NameDialog
          title={t('storage.renameFileTitle')}
          label={t('storage.fileNameLabel')}
          initial={d.item.name}
          confirmLabel={t('storage.rename')}
          onSubmit={(name) => store.renameFile(d.item.entry.id, name)}
          onClose={closeDialog}
        />
      )}
      {d?.kind === 'moveFile' && (
        <MoveDialog
          fileName={d.item.name}
          currentFolderId={d.item.entry.folder_id}
          folders={folders}
          onPick={(to) => moveItem(d.item, to)}
          onClose={closeDialog}
        />
      )}
      <Modal open={d?.kind === 'help'} title={t('storage.helpTitle')} onClose={closeDialog} width={440}>
        <div className="storage-help-text">
          <p>{t('storage.helpLine1')}</p>
          <p>{t('storage.helpLine2')}</p>
          <p>{t('storage.helpLine3')}</p>
        </div>
      </Modal>
      <ConfirmDialog
        open={d?.kind === 'deleteFile'}
        title={t('storage.deleteFileTitle')}
        message={
          <>
            <strong>{d?.kind === 'deleteFile' ? d.item.name : ''}</strong>
            <br />
            {t('storage.deleteFileBody')}
          </>
        }
        confirmLabel={t('common.delete')}
        onClose={closeDialog}
        onConfirm={async () => {
          if (d?.kind !== 'deleteFile') return;
          await store.deleteFile(d.item.entry.id);
          toast.show(t('storage.deleted', { name: d.item.name }));
        }}
      />
      <ConfirmDialog
        open={d?.kind === 'deleteSelected'}
        title={t('storage.selectDeleteTitle', { count: d?.kind === 'deleteSelected' ? d.items.length : 0 })}
        message={
          d?.kind === 'deleteSelected' ? (
            <>
              {d.items.some((p) => p.kind === 'file') && <span className="storage-confirm-line">{t('storage.selectDeleteFiles')}</span>}
              {d.items.some((p) => p.kind === 'folder') && <span className="storage-confirm-line">{t('storage.selectDeleteFolders')}</span>}
            </>
          ) : null
        }
        confirmLabel={t('common.delete')}
        onClose={closeDialog}
        onConfirm={async () => {
          if (d?.kind === 'deleteSelected') await deleteChosen(d.items);
        }}
      />
      <ConfirmDialog
        open={d?.kind === 'deleteFolder'}
        title={t('storage.deleteFolderTitle')}
        message={
          <>
            <strong>{d?.kind === 'deleteFolder' ? d.folder.name : ''}</strong>
            <br />
            {t('storage.deleteFolderBody')}
          </>
        }
        confirmLabel={t('common.delete')}
        onClose={closeDialog}
        onConfirm={async () => {
          if (d?.kind !== 'deleteFolder') return;
          await store.deleteFolder(d.folder.id);
          toast.show(t('storage.deleted', { name: d.folder.name }));
        }}
      />
    </div>
  );
}
