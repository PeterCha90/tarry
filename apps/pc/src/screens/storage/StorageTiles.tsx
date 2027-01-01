import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StorageFolder } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { MenuButton, type MenuItem } from '../../components/Menu';
import { useToast } from '../../components/ui';
import { isThumbImage, useAttachmentDownload, useLocalEntry } from '../../lib/attachmentLocal';
import { formatBytes, formatDate } from '../../lib/format';
import { FilePreview } from './FilePreview';
import { previewKind } from './previewKind';
import type { FileItem } from './storageLogic';

/** Drop-target handlers of a folder tile or a breadcrumb part (built by StorageView). */
export interface DropHandlers {
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
}

export interface DragHandlers {
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

/**
 * Selection mode for one tile: a click picks the tile instead of opening it. `selected` undefined means the tile
 * cannot be picked (the built-in folder, a memo file that cannot be deleted): it is shown dimmed and does nothing.
 */
export interface TilePick {
  selected: boolean | undefined;
  onToggle: () => void;
}

function PickMark({ selected }: { selected: boolean }) {
  return (
    <span className={`storage-check${selected ? ' is-on' : ''}`} aria-hidden="true">
      {selected && <Icon name="check" size={13} />}
    </span>
  );
}

export function FolderTile({ folder, count, onOpen, menu, drop, over, pick }: { folder: Pick<StorageFolder, 'id' | 'name'>; count: number; onOpen: () => void; menu?: MenuItem[]; drop?: DropHandlers; over?: boolean; pick?: TilePick | undefined }) {
  const { t } = useTranslation();
  if (pick) {
    const can = pick.selected !== undefined;
    return (
      <li className={`storage-tile is-picking${pick.selected ? ' is-picked' : ''}`}>
        <button type="button" className="storage-main" aria-label={t('storage.selectItem', { name: folder.name })} aria-pressed={can ? pick.selected : undefined} disabled={!can} onClick={pick.onToggle}>
          <span className="storage-thumb storage-thumb-folder" aria-hidden="true">
            <Icon name="folder" size={34} />
          </span>
          <span className="storage-name" title={folder.name}>{folder.name}</span>
          <span className="storage-meta muted">{t('storage.folderItems', { count })}</span>
        </button>
        {can && <PickMark selected={!!pick.selected} />}
      </li>
    );
  }
  return (
    <li className={`storage-tile${over ? ' is-drop-over' : ''}`} {...drop}>
      <button type="button" className="storage-main" aria-label={t('storage.openFolder', { name: folder.name })} onClick={onOpen}>
        <span className="storage-thumb storage-thumb-folder" aria-hidden="true">
          <Icon name="folder" size={34} />
        </span>
        <span className="storage-name" title={folder.name}>{folder.name}</span>
        <span className="storage-meta muted">{t('storage.folderItems', { count })}</span>
      </button>
      {menu && <MenuButton className="storage-more" label={t('storage.folderMenu', { name: folder.name })} items={menu} />}
    </li>
  );
}

/**
 * A file: image thumbnail when this PC (or the relay) still has the bytes, a file icon otherwise.
 * Clicking shows a picture, PDF, Markdown or text file in place first; anything else is saved to Downloads and
 * revealed, like a chat attachment. A click opens the viewer; saving is the viewer's button or the menu's 다운로드.
 */
export function FileTile({ item, menu, drag, dragging, notFound = false, pick }: { item: FileItem; menu?: (open: () => void, download: () => void) => MenuItem[]; drag?: DragHandlers; dragging?: boolean; /** Neither the server nor this PC has the bytes. */ notFound?: boolean; pick?: TilePick | undefined }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { busy, download } = useAttachmentDownload();
  const [previewing, setPreviewing] = useState(false);
  const kind = previewKind(item.name, item.mime);
  const { ref } = item;
  const expMs = ref.expiresAt ? Date.parse(ref.expiresAt) : NaN;
  const relayExpired = Number.isFinite(expMs) && expMs <= Date.now();
  const image = isThumbImage(item.name, item.mime);
  const { entry, loading } = useLocalEntry(ref, relayExpired || notFound, true);
  // a copy this PC kept still opens, whatever happened to the server's
  const expired = relayExpired && !entry?.local;
  // not before this PC's copy has been looked for
  const missing = notFound && !loading && !entry?.local;
  const gone = expired || missing;
  const save = () => {
    if (busy) return;
    if (gone) {
      toast.show(missing ? t('storage.notFound') : t('chat.downloadExpired'), 'danger');
      return;
    }
    void download(ref);
  };
  // nothing to look at once the bytes are gone: the click says so, like a download would
  const open = () => (gone ? save() : setPreviewing(true));
  const face = (
    <>
      <span className="storage-thumb" aria-hidden="true">
        {entry?.url && !gone ? <img src={entry.url} alt="" draggable={false} /> : <Icon name={image ? 'image' : 'file'} size={30} />}
      </span>
      <span className="storage-name" title={item.name}>{item.name}</span>
      <span className="storage-meta muted">
        {missing ? t('storage.notFound') : expired ? t('chat.fileExpired') : formatBytes(item.size)} · {formatDate(new Date(item.createdAt), false)}
      </span>
    </>
  );
  if (pick) {
    const can = pick.selected !== undefined;
    return (
      <li className={`storage-tile is-picking${pick.selected ? ' is-picked' : ''}`}>
        <button type="button" className={`storage-main${gone ? ' is-expired' : ''}`} aria-label={t('storage.selectItem', { name: item.name })} aria-pressed={can ? pick.selected : undefined} disabled={!can} onClick={pick.onToggle}>
          {face}
        </button>
        {can && <PickMark selected={!!pick.selected} />}
      </li>
    );
  }
  return (
    <li className={`storage-tile${dragging ? ' is-dragging' : ''}`} draggable={drag ? true : undefined} {...drag}>
      <button type="button" className={`storage-main${gone ? ' is-expired' : ''}`} aria-label={t('storage.openFile', { name: item.name })} aria-busy={busy || undefined} onClick={open}>
        {face}
      </button>
      {menu && <MenuButton className="storage-more" label={t('storage.fileMenu', { name: item.name })} items={menu(open, save)} />}
      {previewing && <FilePreview name={item.name} mime={item.mime} file={ref} kind={kind} downloading={busy} onDownload={save} onClose={() => setPreviewing(false)} />}
    </li>
  );
}
