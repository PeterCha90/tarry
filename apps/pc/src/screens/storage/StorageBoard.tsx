import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../../components/ui';
import { useStorage } from '../../data/hooks';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { FolderTree } from './FolderTree';
import { SelfChat } from './SelfChat';
import { StorageView } from './StorageView';
import type { StorageLocation } from './storageLogic';

export const SELF_CHAT_COLLAPSED_KEY = 'tarry.pc.selfChatCollapsed';
/** Below this window width the chat starts collapsed, whatever was saved. */
const NARROW_W = 1000;

/** The personal tab of the storage screen: chat with myself, folder tree, files. */
export function StorageBoard() {
  const { t } = useTranslation();
  const { folders, personalFolderId, ensurePersonalFolder } = useStorage();

  const [saved, save] = usePersistentFlag(SELF_CHAT_COLLAPSED_KEY, false);
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < NARROW_W || saved);
  const boardRef = useRef<HTMLDivElement>(null);
  const toggled = useRef(false);
  const setChat = (next: boolean) => {
    toggled.current = true;
    setCollapsed(next);
    save(next);
  };
  // the button just pressed is gone: keyboard focus goes to its counterpart
  useEffect(() => {
    if (toggled.current) boardRef.current?.querySelector<HTMLElement>('[data-chat-toggle]')?.focus();
  }, [collapsed]);

  const [location, setLocation] = useState<StorageLocation>(null);
  const chose = useRef(false);
  const select = (to: StorageLocation) => {
    chose.current = true;
    setLocation(to);
  };
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void ensurePersonalFolder().then((folder) => {
      if (folder && !chose.current) setLocation(folder.id);
    });
  }, [ensurePersonalFolder]);
  // another device may delete the folder we are in: fall back to the top level
  const here = location !== null && folders.some((f) => f.id === location) ? location : null;

  return (
    <div ref={boardRef} className="storage-board" data-chat={collapsed ? 'closed' : 'open'}>
      {!collapsed && <SelfChat onCollapse={() => setChat(true)} />}
      <nav className="folder-tree" aria-label={t('storage.tree')}>
        {collapsed && (
          <div className="folder-tree-head">
            <IconButton icon="chat" size={16} label={t('storage.selfExpand')} aria-expanded={false} data-chat-toggle onClick={() => setChat(false)} />
          </div>
        )}
        <FolderTree folders={folders} location={here} personalFolderId={personalFolderId} onSelect={select} />
      </nav>
      <StorageView location={here} onLocation={select} />
    </div>
  );
}
