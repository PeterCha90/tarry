import { useTranslation } from 'react-i18next';
import type { StorageFolder } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { MenuButton, type MenuItem } from '../../components/Menu';
import { useToast } from '../../components/ui';
import { isThumbImage, useAttachmentDownload, useLocalEntry } from '../../lib/attachmentLocal';
import { formatBytes, formatDate } from '../../lib/format';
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

export function FolderTile({ folder, count, onOpen, menu, drop, over }: { folder: Pick<StorageFolder, 'id' | 'name'>; count: number; onOpen: () => void; menu?: MenuItem[]; drop?: DropHandlers; over?: boolean }) {
  const { t } = useTranslation();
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
 * Clicking opens it like a chat attachment: save to Downloads and reveal.
 */
export function FileTile({ item, menu, drag, dragging }: { item: FileItem; menu?: (open: () => void) => MenuItem[]; drag?: DragHandlers; dragging?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { busy, download } = useAttachmentDownload();
  const { ref } = item;
  const expMs = ref.expiresAt ? Date.parse(ref.expiresAt) : NaN;
  const relayExpired = Number.isFinite(expMs) && expMs <= Date.now();
  const image = isThumbImage(item.name, item.mime);
  const { entry } = useLocalEntry(ref, relayExpired, true);
  // the copy this PC kept still opens after the relay's 72 hours
  const expired = relayExpired && !entry?.local;
  const open = () => {
    if (busy) return;
    if (expired) {
      toast.show(t('chat.fileGone'), 'danger');
      return;
    }
    void download(ref);
  };
  return (
    <li className={`storage-tile${dragging ? ' is-dragging' : ''}`} draggable={drag ? true : undefined} {...drag}>
      <button type="button" className={`storage-main${expired ? ' is-expired' : ''}`} aria-label={t('storage.openFile', { name: item.name })} aria-busy={busy || undefined} onClick={open}>
        <span className="storage-thumb" aria-hidden="true">
          {entry?.url && !expired ? <img src={entry.url} alt="" draggable={false} /> : <Icon name={image ? 'image' : 'file'} size={30} />}
        </span>
        <span className="storage-name" title={item.name}>{item.name}</span>
        <span className="storage-meta muted">
          {expired ? t('chat.fileExpired') : formatBytes(item.size)} · {formatDate(new Date(item.createdAt), false)}
        </span>
      </button>
      {menu && <MenuButton className="storage-more" label={t('storage.fileMenu', { name: item.name })} items={menu(open)} />}
    </li>
  );
}
