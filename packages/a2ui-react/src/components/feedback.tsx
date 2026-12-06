import type { ComponentOf } from '@tarry/a2ui';
import { useDyn } from '../env.js';
import { parseDate, useNow } from '../format.js';
import { Icon } from '../icons.js';
import { Node } from '../node.js';
import { UiBanner, UiInfoTip, UiProgress, UiSkeleton, UiSpinner, UiStatusDot } from '../ui.js';

export function Banner({ c }: { c: ComponentOf<'Banner'> }) {
  return <UiBanner tone={c.tone} title={c.title} body={c.body} action={c.action ? <Node id={c.action} /> : undefined} />;
}

export function ProgressBar({ c }: { c: ComponentOf<'ProgressBar'> }) {
  const raw = useDyn<number>(c.value);
  const value = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
  return <UiProgress value={value} label={c.label ?? '진행률'} hideLabel={!c.label} />;
}

export function Spinner({ c }: { c: ComponentOf<'Spinner'> }) {
  return (
    <div className="a2-row a2-gap-sm a2-align-center" role="status">
      <UiSpinner label={c.label} />
    </div>
  );
}

export function Skeleton({ c }: { c: ComponentOf<'Skeleton'> }) {
  const lines = c.lines ?? 3;
  return (
    <div className="a2-col a2-gap-sm" role="status" aria-busy="true" aria-label="불러오는 중">
      {Array.from({ length: lines }, (_, i) => (
        <UiSkeleton key={i} width={i === lines - 1 && lines > 1 ? '60%' : '100%'} height={14} />
      ))}
    </div>
  );
}

export function StatusDot({ c }: { c: ComponentOf<'StatusDot'> }) {
  return (
    <span className="a2-row a2-gap-sm a2-align-center">
      <UiStatusDot status={c.status} label={c.label} />
      <span className="a2-text a2-text-label">{c.label}</span>
    </span>
  );
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** `1:02:03` or `02:03`. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export function Timer({ c }: { c: ComponentOf<'Timer'> }) {
  const now = useNow(1000);
  const target = parseDate(c.until ?? c.since);
  if (!target) return <span className="a2-muted">시간을 알 수 없어요</span>;
  const counting = c.until !== undefined;
  const seconds = counting ? (target.getTime() - now) / 1000 : (now - target.getTime()) / 1000;
  const done = counting && seconds <= 0;
  return (
    <span className="a2-timer" role="timer" aria-live="off">
      <Icon name="clock" size={16} />
      <span className="a2-mono">{done ? '종료' : formatClock(seconds)}</span>
      <span className="a2-caption a2-muted">{counting ? (done ? '' : '남음') : '경과'}</span>
    </span>
  );
}

export function Stepper({ c }: { c: ComponentOf<'Stepper'> }) {
  return (
    <ol className="a2-stepper" aria-label="진행 단계">
      {c.steps.map((s, i) => (
        <li key={i} className={`a2-step a2-step-${s.state}`} {...(s.state === 'current' ? { 'aria-current': 'step' as const } : {})}>
          <span className="a2-step-dot" aria-hidden="true">
            {s.state === 'done' ? <Icon name="check" size={12} /> : i + 1}
          </span>
          <span>{s.label}</span>
          <span className="a2-sr-only">{s.state === 'done' ? ' (완료)' : s.state === 'current' ? ' (진행 중)' : ' (예정)'}</span>
        </li>
      ))}
    </ol>
  );
}

export function InfoTip({ c }: { c: ComponentOf<'InfoTip'> }) {
  return <UiInfoTip text={c.text} />;
}
