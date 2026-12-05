// Korean reminder copy. `formatDurationKo` / `formatRemaining` are ported 1:1 from
// packages/shared/src/reminders.ts (parity is checked by reminder-text.test.ts).

const MIN_MS = 60_000;

export type ReminderTargetKind = 'due' | 'start';

export function formatDurationKo(totalMinutes: number): string {
  const m = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(`${days}일`);
    if (hours > 0) parts.push(`${hours}시간`);
  } else if (hours > 0) {
    parts.push(`${hours}시간`);
    if (mins > 0) parts.push(`${mins}분`);
  } else {
    parts.push(`${mins}분`);
  }
  return parts.join(' ');
}

export function formatRemaining(remainingMs: number, kind: ReminderTargetKind = 'due'): string {
  if (remainingMs <= 0) return kind === 'due' ? '이미 마감이 지났어요' : '이미 시작했어요';
  const totalMin = Math.floor(remainingMs / MIN_MS);
  if (totalMin < 1) return kind === 'due' ? '곧 마감이에요' : '곧 시작해요';
  return `${formatDurationKo(totalMin)} 뒤 ${kind === 'due' ? '마감이에요' : '시작해요'}`;
}

export interface DueNotification {
  id: string;
  user_id: string;
  reminder_id: string;
  fire_at: string;
  target_type: 'todo' | 'event';
  target_id: string;
  offset_min: number;
  title: string | null;
  target_at: string;
}

export interface ReminderMessage {
  title: string;
  body: string;
}

/**
 * Remaining time is measured from the moment the notification is built (it can be up to a few minutes
 * after fire_at), so a "2시간 전" reminder reads "1시간 59분 뒤 ..." when the cron ran late.
 */
export function buildReminderMessage(n: DueNotification, nowMs = Date.now()): ReminderMessage {
  const kind: ReminderTargetKind = n.target_type === 'todo' ? 'due' : 'start';
  const remaining = Date.parse(n.target_at) - nowMs;
  const body = formatRemaining(remaining, kind);
  const label = n.target_type === 'todo' ? 'Todo' : '일정';
  const title = n.title && n.title.trim().length > 0 ? n.title.trim() : label;
  return { title, body };
}
