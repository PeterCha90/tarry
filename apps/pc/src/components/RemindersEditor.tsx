import { useState } from 'react';
import {
  MAX_REMINDERS_PER_ITEM,
  canAddReminder,
  offsetFromInput,
  planReminders,
  reminderOffsetLabel,
  type OffsetUnit,
} from '@tarry/shared';
import { Icon } from './Icon';
import { Button, Input, Select } from './ui';

const PRESETS: { value: number; label: string }[] = [
  { value: 0, label: '정각' },
  { value: 10, label: '10분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: 120, label: '2시간 전' },
  { value: 1440, label: '1일 전' },
  { value: 2880, label: '2일 전' },
];

const UNIT_LABEL: Record<OffsetUnit, string> = { minute: '분', hour: '시간', day: '일' };

/**
 * Reminder offsets editor (NOTI-2, 7, 8, 9). Max 5, presets plus custom interval, and a
 * heads-up for offsets whose time has already passed (those are skipped, never sent late).
 */
export function RemindersEditor({ offsets, onChange, targetAt, max = MAX_REMINDERS_PER_ITEM }: { offsets: number[]; onChange: (next: number[]) => void; targetAt?: string | null; max?: number }) {
  const [preset, setPreset] = useState<string>('60');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<OffsetUnit>('hour');
  const [message, setMessage] = useState<string | null>(null);

  const full = !canAddReminder(offsets.length, max);
  const sorted = [...offsets].sort((a, b) => b - a);
  const plan = targetAt ? planReminders({ targetAt, offsetsMin: sorted }) : null;
  const skipped = new Set(plan?.skipped.map((s) => s.offset_min));

  function add(value: number | null) {
    setMessage(null);
    if (value === null) return setMessage('올바른 시간을 입력해 주세요 (0 이상의 정수)');
    if (offsets.includes(value)) return setMessage('이미 추가한 알림이에요');
    if (full) return setMessage(`알림은 최대 ${max}개까지 추가할 수 있어요`);
    onChange([...offsets, value]);
  }

  return (
    <div className="reminders">
      <div className="reminders-head">
        <span className="field-label"><Icon name="bell" size={14} /> 알림</span>
        <span className="muted small" aria-label="알림 개수">{offsets.length}/{max}</span>
      </div>

      {sorted.length === 0 ? (
        <p className="muted small">알림이 없어요</p>
      ) : (
        <ul className="chip-list" aria-label="설정된 알림">
          {sorted.map((o) => (
            <li key={o} className={`chip${skipped.has(o) ? ' chip-skipped' : ''}`} title={skipped.has(o) ? '이미 지난 시각이라 건너뛰어요' : undefined}>
              {reminderOffsetLabel(o)}
              {skipped.has(o) && <span className="chip-note">지남</span>}
              <button type="button" aria-label={`${reminderOffsetLabel(o)} 알림 삭제`} className="chip-x" onClick={() => onChange(offsets.filter((x) => x !== o))}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="reminders-add">
        <Select aria-label="알림 시간 선택" value={preset} onChange={(e) => setPreset(e.target.value)} disabled={full}>
          {PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </Select>
        <Button size="md" icon="plus" disabled={full} onClick={() => add(Number(preset))}>추가</Button>
      </div>
      <div className="reminders-add">
        <Input aria-label="직접 입력 숫자" type="number" min={0} inputMode="numeric" placeholder="직접 입력" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={full} />
        <Select aria-label="직접 입력 단위" value={unit} onChange={(e) => setUnit(e.target.value as OffsetUnit)} disabled={full}>
          {(Object.keys(UNIT_LABEL) as OffsetUnit[]).map((u) => <option key={u} value={u}>{UNIT_LABEL[u]} 전</option>)}
        </Select>
        <Button size="md" disabled={full || amount === ''} onClick={() => { add(offsetFromInput(Number(amount), unit)); setAmount(''); }}>추가</Button>
      </div>

      {message && <p className="field-error" role="alert">{message}</p>}
      {plan && plan.skipped.length > 0 && !plan.targetPassed && (
        <p className="field-hint">이미 지난 알림은 건너뛰어요. {plan.remainingText}.</p>
      )}
    </div>
  );
}
