import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, Select, useToast } from '../../components/ui';
import { useConversations } from '../../data/hooks';

const PERIODS = [
  { days: 7, label: 'periodDelete.d7' },
  { days: 30, label: 'periodDelete.d30' },
  { days: 90, label: 'periodDelete.d90' },
  { days: 365, label: 'periodDelete.y1' },
] as const;

/** CHAT-8: delete messages older than a period, on every device. */
export function PeriodDeleteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { deleteBefore } = useConversations();
  const toast = useToast();
  const [days, setDays] = useState(30);
  return (
      <Modal
        open={open}
        title={t('periodDelete.title')}
        onClose={onClose}
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button
              variant="danger"
              onClick={async () => {
                const n = await deleteBefore(new Date(Date.now() - days * 86_400_000));
                onClose();
                toast.show(n > 0 ? t('periodDelete.deleted', { count: n }) : t('periodDelete.none'));
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="muted">{t('periodDelete.body')}</p>
        <Select aria-label={t('periodDelete.period')} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {PERIODS.map((p) => <option key={p.days} value={p.days}>{t(p.label)}</option>)}
        </Select>
      </Modal>
  );
}
