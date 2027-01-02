import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../../components/ui';
import { useStorage } from '../../data/hooks';
import { usePersistentFlag } from '../../lib/usePersistentFlag';
import { FolderTree } from './FolderTree';
import { SelfChat } from './SelfChat';
import { StorageView } from './StorageView';
import { storageColumns, type StorageLocation } from './storageLogic';

export const SELF_CHAT_COLLAPSED_KEY = 'tarry.pc.selfChatCollapsed';

/** The personal tab of the storage screen: chat with myself, folder tree, files. */
export function StorageBoard() {
  const { t } = useTranslation();
  const { folders, personalFolderId, ensurePersonalFolder } = useStorage();

  const [saved, save] = usePersistentFlag(SELF_CHAT_COLLAPSED_KEY, false);
  const [byHand, setByHand] = useState(false);
  // the board, not the window: the side menu's width varies. Unmeasured counts as wide.
  const [width, setWidth] = useState(Infinity);
  const boardRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = boardRef.current!;
    const measure = (w: number) => {
      // a hidden board reports 0
      if (w <= 0) return;
      setWidth(w);
      if (storageColumns(w, false, true).tree) setByHand(false);
    };
    measure(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => measure(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const show = storageColumns(width, saved, byHand);

  const toggled = useRef(false);
  const setChat = (open: boolean) => {
    toggled.current = true;
    // narrow: a passing state, the saved choice stays
    if (storageColumns(width, false, false).chat) save(!open);
    else setByHand(open);
  };
  // the button just pressed is gone: keyboard focus goes to its counterpart (never after a resize)
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    boardRef.current?.querySelector<HTMLElement>('[data-chat-toggle]')?.focus();
  }, [show.chat]);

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
    <div ref={boardRef} className="storage-board" data-columns={!show.chat ? 'tree-files' : show.tree ? 'all' : 'chat-files'}>
      {show.chat && <SelfChat onCollapse={() => setChat(false)} />}
      <div className="tree-column" hidden={!show.tree}>
        {!show.chat && (
          <div className="folder-tree-head">
            <IconButton icon="chat" size={16} label={t('storage.selfExpand')} aria-expanded={false} data-chat-toggle onClick={() => setChat(true)} />
          </div>
        )}
        <nav className="folder-tree" aria-label={t('storage.tree')}>
          <FolderTree folders={folders} location={here} personalFolderId={personalFolderId} onSelect={select} />
        </nav>
      </div>
      <StorageView location={here} onLocation={select} />
    </div>
  );
}
