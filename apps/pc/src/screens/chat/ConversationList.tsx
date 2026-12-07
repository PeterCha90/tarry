import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { Button, ConfirmDialog, IconButton, Modal, Select, useToast } from '../../components/ui';
import { useConversations } from '../../data/hooks';
import { relativeDay } from '../../lib/format';

const PERIODS = [
  { days: 7, label: '7일 이전' },
  { days: 30, label: '30일 이전' },
  { days: 90, label: '90일 이전' },
  { days: 365, label: '1년 이전' },
];

export function ConversationList({ activeId, onSelect, onCreate }: { activeId: string | undefined; onSelect: (id: string) => void; onCreate: () => void }) {
  const { conversations, deleteConversation, deleteBefore } = useConversations();
  const toast = useToast();
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [days, setDays] = useState(30);

  return (
    <aside className="convs" aria-label="대화 목록">
      <div className="convs-head">
        <h3>대화</h3>
        <div className="row">
          <IconButton icon="trash" label="기간별로 지우기" onClick={() => setPeriodOpen(true)} />
          <IconButton icon="plus" label="새 대화" onClick={onCreate} />
        </div>
      </div>
      <ul className="conv-list">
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

      <Modal
        open={periodOpen}
        title="기간별로 지우기"
        onClose={() => setPeriodOpen(false)}
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPeriodOpen(false)}>취소</Button>
            <Button
              variant="danger"
              onClick={async () => {
                const n = await deleteBefore(new Date(Date.now() - days * 86_400_000));
                setPeriodOpen(false);
                toast.show(n > 0 ? `메시지 ${n}개를 삭제했어요` : '지울 메시지가 없어요');
              }}
            >
              삭제
            </Button>
          </>
        }
      >
        <p className="muted">선택한 기간보다 오래된 메시지를 모든 기기에서 지워요. 메모장의 오래된 메모도 함께 지워지고, 메모장 자체는 남아요.</p>
        <Select aria-label="삭제 기간" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {PERIODS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}
        </Select>
      </Modal>
    </aside>
  );
}
