import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStorage } from '../../data/hooks';
import { FolderTree } from './FolderTree';
import { SelfChat } from './SelfChat';
import { StorageView } from './StorageView';
import type { StorageLocation } from './storageLogic';

/** The personal tab of the storage screen: one content pane (chat with myself, or files), then the folder tree. */
export function StorageBoard() {
  const { t } = useTranslation();
  const { folders, personalFolderId, ensurePersonalFolder } = useStorage();

  // `folder` is the one the files pane shows; it stays while the chat is up, and is unset until files were first shown
  const [pane, setPane] = useState<{ chat: boolean; folder?: StorageLocation }>({ chat: true });
  const showChat = () => setPane((p) => ({ ...p, chat: true }));
  const showFiles = (folder: StorageLocation) => setPane({ chat: false, folder });
  /** Going to a folder, by tree, tile or breadcrumb: the personal folder is the chat. */
  const go = (to: StorageLocation) => (to !== null && to === personalFolderId ? showChat() : showFiles(to));

  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void ensurePersonalFolder();
  }, [ensurePersonalFolder]);
  // another device may delete the folder we are in: fall back to the top level
  const here = pane.folder != null && folders.some((f) => f.id === pane.folder) ? pane.folder : null;

  // the control just used may be gone with its pane: these put the focus on its counterpart
  const boardRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<'show-files' | 'show-chat' | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    boardRef.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.current}"]`)?.focus();
    focusNext.current = null;
  }, [pane]);

  return (
    <div ref={boardRef} className="storage-board">
      {pane.chat && (
        <SelfChat
          onShowFiles={
            personalFolderId === null
              ? undefined
              : () => {
                  focusNext.current = 'show-chat';
                  showFiles(personalFolderId);
                }
          }
        />
      )}
      {/* hidden rather than removed, so uploads keep their progress and cancel buttons */}
      {pane.folder !== undefined && (
        <StorageView
          location={here}
          hidden={pane.chat}
          onLocation={(to) => {
            // a tile or breadcrumb that leads to the chat disappears with the files
            if (to !== null && to === personalFolderId) focusNext.current = 'show-files';
            go(to);
          }}
          onShowChat={
            here !== null && here === personalFolderId
              ? () => {
                  focusNext.current = 'show-files';
                  showChat();
                }
              : undefined
          }
        />
      )}
      <div className="tree-column">
        <nav className="folder-tree" aria-label={t('storage.tree')}>
          <FolderTree folders={folders} location={here} chat={pane.chat} personalFolderId={personalFolderId} onSelect={go} onChat={showChat} />
        </nav>
      </div>
    </div>
  );
}
