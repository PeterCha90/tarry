import { useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { OverlayScrollbar } from '../../components/OverlayScrollbar';
import { ConfirmDialog, IconButton, useToast } from '../../components/ui';
import { useConversations } from '../../data/hooks';
import { relativeDay } from '../../lib/format';


export function ConversationList({ activeId, onSelect, onCreate, onCollapse }: { activeId: string | undefined; onSelect: (id: string) => void; onCreate: () => void; onCollapse?: () => void }) {
  const { conversations, deleteConversation } = useConversations();
  const toast = useToast();
  const [toDelete, setToDelete] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  return (
    <aside className="convs" aria-label="대화 목록">
      <div className="convs-head">
        {onCollapse && (
          <IconButton icon="chevron-right" label="대화 목록 접기" aria-expanded aria-controls="conversation-list" className="convs-collapse" onClick={onCollapse} />
        )}
        <IconButton icon="plus" label="새 대화" onClick={onCreate} />
      </div>
      <div className="oscroll-host">
        <ul ref={listRef} className="conv-list">
          {conversations.map((c) => (
            <li key={c.id}>
              <div className={`conv${c.id === activeId ? ' conv-active' : ''}`}>
                <button type="button" className="conv-main" onClick={() => onSelect(c.id)} aria-current={c.id === activeId ? 'page' : undefined}>
                  {c.kind === 'notes' ? (
                    // 메모장 is pinned at the top, always named 메모장 and cannot be deleted
                    <>
                      <span className="conv-title truncate">메모장</span>
                      <span className="muted small">나만 보는 메모</span>
                    </>
                  ) : (
                    <>
                      <span className="conv-title truncate">{c.title || '새 대화'}</span>
                      <span className="muted small">{relativeDay(new Date(c.updated_at))}</span>
                    </>
                  )}
                </button>
                {c.kind === 'notes' && (
                  <span className="conv-pin" title="고정된 메모장" aria-hidden="true">
                    <Icon name="pin" size={14} />
                  </span>
                )}
                {c.kind !== 'notes' && (
                  <button type="button" className="conv-del" aria-label={`${c.title || '새 대화'} 삭제`} onClick={() => setToDelete(c.id)}>
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </li>
          ))}
          {conversations.filter((c) => c.kind !== 'notes').length === 0 && <li className="muted small conv-empty">아직 대화가 없어요</li>}
        </ul>
        <OverlayScrollbar scrollRef={listRef} />
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        title="대화를 삭제할까요?"
        message="이 대화의 메시지가 모든 기기에서 지워져요. 되돌릴 수 없어요."
        confirmLabel="삭제"
        onClose={() => setToDelete(null)}
        onConfirm={async () => {
          if (toDelete) await deleteConversation(toDelete);
          toast.show('대화를 삭제했어요');
        }}
      />

    </aside>
  );
}
