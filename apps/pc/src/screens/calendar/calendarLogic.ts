import type { CalendarEvent } from '@tarry/shared';
import { addDays, isSameDay, startOfDay, startOfWeek } from '../../lib/format';

export type CalendarView = 'month' | 'week' | 'day';

/** 6 rows x 7 columns (Sunday first) covering the month containing `anchor`. */
export function monthMatrix(anchor: Date): Date[][] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeek(first);
  return Array.from({ length: 6 }, (_, r) => Array.from({ length: 7 }, (_, c) => addDays(start, r * 7 + c)));
}

export function weekDays(anchor: Date): Date[] {
  const s = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

/** Events that touch `day` (multi-day and all-day included). */
export function eventsOnDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  const s = startOfDay(day).getTime();
  const e = s + 86_400_000;
  return events
    .filter((ev) => {
      const es = Date.parse(ev.start_at);
      let ee = Date.parse(ev.end_at);
      if (ee <= es) ee = es + 1; // zero-length events still show on their day
      return es < e && ee > s;
    })
    .sort((a, b) => Number(b.all_day) - Number(a.all_day) || Date.parse(a.start_at) - Date.parse(b.start_at));
}

export interface PositionedEvent {
  event: CalendarEvent;
  /** 0..1440 minutes from the top of the day */
  top: number;
  height: number;
  col: number;
  cols: number;
}

/** Greedy column packing for overlapping timed events of one day. */
export function layoutDay(events: CalendarEvent[], day: Date, minHeight = 24): PositionedEvent[] {
  const dayStart = startOfDay(day).getTime();
  const timed = eventsOnDay(events, day)
    .filter((e) => !e.all_day)
    .map((event) => {
      const s = Math.max(Date.parse(event.start_at), dayStart);
      const e = Math.min(Date.parse(event.end_at), dayStart + 86_400_000);
      const top = (s - dayStart) / 60_000;
      const height = Math.max((e - s) / 60_000, minHeight);
      return { event, top, height, col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.height - a.height);

  let cluster: typeof timed = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    cluster.forEach((c) => (c.cols = cols));
    cluster = [];
  };
  for (const item of timed) {
    if (cluster.length && item.top >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.top + c.height > item.top).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col += 1;
    item.col = col;
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.top + item.height);
  }
  flush();
  return timed;
}

export function rangeLabel(view: CalendarView, anchor: Date): string {
  if (view === 'month') return `${anchor.getFullYear()}년 ${anchor.getMonth() + 1}월`;
  if (view === 'day') return `${anchor.getFullYear()}년 ${anchor.getMonth() + 1}월 ${anchor.getDate()}일`;
  const days = weekDays(anchor);
  const a = days[0]!;
  const b = days[6]!;
  return a.getMonth() === b.getMonth()
    ? `${a.getFullYear()}년 ${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getDate()}일`
    : `${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getMonth() + 1}월 ${b.getDate()}일`;
}

export function isToday(d: Date, now = new Date()): boolean {
  return isSameDay(d, now);
}
