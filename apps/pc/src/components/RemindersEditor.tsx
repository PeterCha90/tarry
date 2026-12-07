import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_REMINDERS_PER_ITEM,
  canAddReminder,
  offsetFromInput,
  planReminders,
  type OffsetUnit,
} from '@tarry/shared';
import { offsetLabel, remainingText } from '../i18n/sharedText';
import { Icon } from './Icon';
import { Button, Input, Select } from './ui';

const PRESETS = [0, 10, 30, 60, 120, 1440, 2880] as const;

const UNIT_KEY = { minute: 'reminders.unitMinute', hour: 'reminders.unitHour', day: 'reminders.unitDay' } as const;

/**
 * Reminder offsets editor (NOTI-2, 7, 8, 9). Max 5, presets plus custom interval, and a
 * heads-up for offsets whose time has already passed (those are skipped, never sent late).
 */
export function RemindersEditor({ offsets, onChange, targetAt, max = MAX_REMINDERS_PER_ITEM }: { offsets: number[]; onChange: (next: number[]) => void; targetAt?: string | null; max?: number }) {
  const { t } = useTranslation();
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
    if (value === null) return setMessage(t('reminders.invalid'));
    if (offsets.includes(value)) return setMessage(t('reminders.duplicate'));
    if (full) return setMessage(t('reminders.max', { max }));
    onChange([...offsets, value]);
  }

  return (
    <div className="reminders">
      <div className="reminders-head">
        <span className="field-label"><Icon name="bell" size={14} /> {t('reminders.title')}</span>
        <span className="muted small" aria-label={t('reminders.count')}>{offsets.length}/{max}</span>
      </div>

      {sorted.length === 0 ? (
        <p className="muted small">{t('reminders.none')}</p>
      ) : (
        <ul className="chip-list" aria-label={t('reminders.list')}>
          {sorted.map((o) => (
            <li key={o} className={`chip${skipped.has(o) ? ' chip-skipped' : ''}`} title={skipped.has(o) ? t('reminders.skippedHint') : undefined}>
              {offsetLabel(o)}
              {skipped.has(o) && <span className="chip-note">{t('reminders.passed')}</span>}
              <button type="button" aria-label={t('reminders.remove', { label: offsetLabel(o) })} className="chip-x" onClick={() => onChange(offsets.filter((x) => x !== o))}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="reminders-add">
        <Select aria-label={t('reminders.pick')} value={preset} onChange={(e) => setPreset(e.target.value)} disabled={full}>
          {PRESETS.map((p) => <option key={p} value={p}>{offsetLabel(p)}</option>)}
        </Select>
        <Button size="md" icon="plus" disabled={full} onClick={() => add(Number(preset))}>{t('common.add')}</Button>
      </div>
      <div className="reminders-add">
        <Input aria-label={t('reminders.customAmount')} type="number" min={0} inputMode="numeric" placeholder={t('reminders.custom')} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={full} />
        <Select aria-label={t('reminders.customUnit')} value={unit} onChange={(e) => setUnit(e.target.value as OffsetUnit)} disabled={full}>
          {(Object.keys(UNIT_KEY) as OffsetUnit[]).map((u) => <option key={u} value={u}>{t('reminders.unitBefore', { unit: t(UNIT_KEY[u]) })}</option>)}
        </Select>
        <Button size="md" disabled={full || amount === ''} onClick={() => { add(offsetFromInput(Number(amount), unit)); setAmount(''); }}>{t('common.add')}</Button>
      </div>

      {message && <p className="field-error" role="alert">{message}</p>}
      {plan && plan.skipped.length > 0 && !plan.targetPassed && (
        <p className="field-hint">{t('reminders.pastSkipped', { remaining: remainingText(plan.remainingMs, 'due') })}</p>
      )}
    </div>
  );
}
