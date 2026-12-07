import { useState } from 'react';
import { Button, Modal, Select, useToast } from '../../components/ui';
import { useConversations } from '../../data/hooks';

const PERIODS = [
  { days: 7, label: '7일 이전' },
  { days: 30, label: '30일 이전' },
  { days: 90, label: '90일 이전' },
  { days: 365, label: '1년 이전' },
];

/** CHAT-8: delete messages older than a period, on every device. */
export function PeriodDeleteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { deleteBefore } = useConversations();
  const toast = useToast();
  const [days, setDays] = useState(30);
  return (
      <Modal
        open={open}
        title="기간별로 지우기"
        onClose={onClose}
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>취소</Button>
            <Button
              variant="danger"
              onClick={async () => {
                const n = await deleteBefore(new Date(Date.now() - days * 86_400_000));
                onClose();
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
  );
}
