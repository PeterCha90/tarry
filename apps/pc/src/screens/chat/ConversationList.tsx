import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { OverlayScrollbar } from '../../components/OverlayScrollbar';
import { ConfirmDialog, IconButton, useToast } from '../../components/ui';
import { useConversations } from '../../data/hooks';
import type { SearchHit } from '../../data/ports';
import { relativeDay } from '../../lib/format';
import { SearchField, SearchResults } from './ConversationSearch';


export function ConversationList({ activeId, onSelect, onCreate, onCollapse, onOpenHit }: { activeId: string | undefined; onSelect: (id: string) => void; onCreate: () => void; onCollapse?: () => void; onOpenHit?: (hit: SearchHit) => void }) {
  const { t } = useTranslation();
  const { conversations, deleteConversation } = useConversations();
  const toast = useToast();
  const [toDelete, setToDelete] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';

  return (
    <aside className="convs" aria-label={t('chat.listLabel')}>
      <div className="convs-head">
        {onCollapse && (
          <IconButton icon="chevron-right" label={t('chat.collapseList')} aria-expanded aria-controls="conversation-list" className="convs-collapse" onClick={onCollapse} />
        )}
        <IconButton icon="plus" label={t('chat.newConversation')} onClick={onCreate} />
      </div>
      <SearchField value={query} onChange={setQuery} />
      <div className="oscroll-host">
        {searching ? (
          <SearchResults query={query} onPick={(hit) => onOpenHit?.(hit)} listRef={listRef} />
        ) : (
        <ul ref={listRef} className="conv-list">
          {conversations.map((c) => (
            <li key={c.id}>
              <div className={`conv${c.id === activeId ? ' conv-active' : ''}`}>
                <button type="button" className={`conv-main${c.kind === 'notes' ? ' conv-main-notes' : ''}`} onClick={() => onSelect(c.id)} aria-current={c.id === activeId ? 'page' : undefined}>
                  {c.kind === 'notes' ? (
                    // 보관소 is pinned at the top, always named 보관소 and cannot be deleted
                    <>
                      <span className="conv-emoji" aria-hidden="true">🗄️</span>
                      <span className="conv-text">
                        <span className="conv-title truncate">{t('chat.notes')}</span>
                        <span className="muted small">{t('chat.notesSub')}</span>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="conv-title truncate">{c.title || t('chat.newConversation')}</span>
                      <span className="muted small">{relativeDay(new Date(c.updated_at))}</span>
                    </>
                  )}
                </button>
                {c.kind === 'notes' && (
                  <span className="conv-pin" title={t('chat.pinnedNotes')} aria-hidden="true">
                    <Icon name="pin" size={14} />
                  </span>
                )}
                {c.kind !== 'notes' && (
                  <button type="button" className="conv-del" aria-label={t('chat.deleteNamed', { title: c.title || t('chat.newConversation') })} onClick={() => setToDelete(c.id)}>
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </li>
          ))}
          {conversations.filter((c) => c.kind !== 'notes').length === 0 && <li className="muted small conv-empty">{t('chat.noConversations')}</li>}
        </ul>
        )}
        <OverlayScrollbar key={searching ? 'results' : 'list'} scrollRef={listRef} />
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        title={t('chat.deleteTitle')}
        message={t('chat.deleteBody')}
        confirmLabel={t('common.delete')}
        onClose={() => setToDelete(null)}
        onConfirm={async () => {
          if (toDelete) await deleteConversation(toDelete);
          toast.show(t('chat.deleted'));
        }}
      />

    </aside>
  );
}
