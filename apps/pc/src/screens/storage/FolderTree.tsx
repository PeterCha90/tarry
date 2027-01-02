import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StorageFolder } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { folderPath, folderTree, type StorageLocation } from './storageLogic';

/**
 * "All", then the personal folder, then the other folders, each followed by its children. The personal folder's row
 * is there before the folder is: it is the way back to the chat.
 */
export function FolderTree({
  folders,
  location,
  chat,
  personalFolderId,
  onSelect,
  onChat,
}: {
  folders: readonly StorageFolder[];
  /** The folder of the files pane; ignored while the chat is up. */
  location: StorageLocation;
  /** The chat is up: the personal row is the current one. */
  chat: boolean;
  personalFolderId: string | null;
  onSelect(to: StorageLocation): void;
  /** The personal row, while it has no folder to select. */
  onChat(): void;
}) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const ordered = useMemo(() => {
    const all = folderTree(folders);
    const at = all.findIndex((r) => r.folder.id === personalFolderId);
    if (at < 0) return all;
    const depth = all[at]!.depth;
    let end = at + 1;
    while (end < all.length && all[end]!.depth > depth) end++;
    const own = all.slice(at, end).map((r) => ({ ...r, depth: r.depth - depth + 1 }));
    return [...own, ...all.slice(0, at), ...all.slice(end)];
  }, [folders, personalFolderId]);
  const parents = useMemo(() => new Set(folders.map((f) => f.parent_id)), [folders]);

  const missing = !folders.some((f) => f.id === personalFolderId);

  // a folder chosen elsewhere (a tile, the breadcrumb) must be visible here
  useEffect(() => {
    const above = folderPath(folders, location).slice(0, -1);
    setClosed((cur) => (above.some((f) => cur.has(f.id)) ? new Set([...cur].filter((id) => !above.some((f) => f.id === id))) : cur));
    // only a change of place opens branches: the user may close the one they are in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);

  const rows: typeof ordered = [];
  let hiddenBelow = Infinity;
  for (const r of ordered) {
    if (r.depth > hiddenBelow) continue;
    hiddenBelow = closed.has(r.folder.id) ? r.depth : Infinity;
    rows.push(r);
  }

  const toggle = (id: string) =>
    setClosed((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const item = (name: string, current: boolean, choose: () => void) => (
    <button type="button" className="tree-item" aria-current={current ? 'true' : undefined} title={name} onClick={choose}>
      <Icon name="folder" size={15} />
      <span className="truncate">{name}</span>
    </button>
  );
  const folderItem = (id: StorageLocation, name: string) => item(name, chat ? id !== null && id === personalFolderId : id === location, () => onSelect(id));

  const list = rows.map(({ folder, depth }) => {
    const open = !closed.has(folder.id);
    return (
      <li key={folder.id === personalFolderId ? 'personal' : folder.id} className="tree-row" style={{ paddingLeft: (depth - 1) * 16 }}>
        {parents.has(folder.id) ? (
          <button
            type="button"
            className="tree-toggle"
            aria-expanded={open}
            aria-label={t(open ? 'storage.collapseFolder' : 'storage.expandFolder', { name: folder.name })}
            onClick={() => toggle(folder.id)}
          >
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
          </button>
        ) : (
          <span className="tree-gap" />
        )}
        {folderItem(folder.id, folder.name)}
      </li>
    );
  });
  // in the same array, with the same key and shape as the real row: the focus stays on it when the folder appears
  if (missing) {
    list.unshift(
      <li key="personal" className="tree-row">
        <span className="tree-gap" />
        {item(t('storage.personalFolder'), chat, onChat)}
      </li>,
    );
  }

  return (
    <ul className="tree-list">
      <li className="tree-row">
        <span className="tree-gap" />
        {folderItem(null, t('storage.all'))}
      </li>
      {list}
    </ul>
  );
}
