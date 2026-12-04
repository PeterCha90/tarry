import { describe, expect, it } from 'vitest';
import {
  canAddReminder,
  formatDurationKo,
  formatRemaining,
  offsetFromInput,
  planReminders,
  reminderOffsetLabel,
} from './reminders.js';

const NOW = Date.parse('2026-12-05T09:00:00Z');
const at = (minFromNow: number) => new Date(NOW + minFromNow * 60_000).toISOString();

describe('planReminders', () => {
  it('schedules the default 2h reminder for a far due date', () => {
    const p = planReminders({ targetAt: at(24 * 60), now: NOW });
    expect(p.schedule).toEqual([{ offset_min: 120, fire_at: at(24 * 60 - 120) }]);
    expect(p.skipped).toEqual([]);
    expect(p.targetPassed).toBe(false);
  });

  it('NOTI-9: due in 1h skips the default 2h reminder and says "1시간 뒤 마감이에요"', () => {
    const p = planReminders({ targetAt: at(60), now: NOW });
    expect(p.schedule).toEqual([]);
    expect(p.skipped).toEqual([{ offset_min: 120, fire_at: at(-60), reason: 'past' }]);
    expect(p.remainingText).toBe('1시간 뒤 마감이에요');
  });

  it('NOTI-9: past reminders skipped, later ones still scheduled', () => {
    const p = planReminders({ targetAt: at(90), offsetsMin: [1440, 120, 60, 10], now: NOW });
    expect(p.schedule.map((s) => s.offset_min)).toEqual([60, 10]);
    expect(p.skipped.map((s) => s.offset_min)).toEqual([1440, 120]);
  });

  it('fire time exactly now is skipped (never fire immediately)', () => {
    const p = planReminders({ targetAt: at(120), now: NOW });
    expect(p.schedule).toEqual([]);
    expect(p.skipped).toHaveLength(1);
  });

  it('one minute in the future is scheduled', () => {
    const p = planReminders({ targetAt: at(121), now: NOW });
    expect(p.schedule).toHaveLength(1);
  });

  it('target already passed: everything skipped', () => {
    const p = planReminders({ targetAt: at(-5), offsetsMin: [0, 10], now: NOW });
    expect(p.schedule).toEqual([]);
    expect(p.skipped).toHaveLength(2);
    expect(p.targetPassed).toBe(true);
    expect(p.remainingText).toBe('이미 마감이 지났어요');
  });

  it('offset 0 fires at the target time', () => {
    const p = planReminders({ targetAt: at(30), offsetsMin: [0], now: NOW });
    expect(p.schedule).toEqual([{ offset_min: 0, fire_at: at(30) }]);
  });

  it('caps at 5 reminders (first five unique win) and reports over_limit', () => {
    const p = planReminders({ targetAt: at(10_000), offsetsMin: [1, 2, 3, 4, 5, 6, 7], now: NOW });
    expect(p.schedule).toHaveLength(5);
    expect(p.rejected).toEqual([
      { offset_min: 6, reason: 'over_limit' },
      { offset_min: 7, reason: 'over_limit' },
    ]);
  });

  it('dedupes and rejects invalid offsets without counting them toward the cap', () => {
    const p = planReminders({ targetAt: at(10_000), offsetsMin: [10, 10, -5, 1.5, NaN, 20], now: NOW });
    expect(p.schedule.map((s) => s.offset_min).sort((a, b) => a - b)).toEqual([10, 20]);
    expect(p.rejected.map((r) => r.reason)).toEqual(['duplicate', 'invalid', 'invalid', 'invalid']);
  });

  it('schedule sorted by fire time ascending', () => {
    const p = planReminders({ targetAt: at(3000), offsetsMin: [10, 1440, 120], now: NOW });
    expect(p.schedule.map((s) => s.offset_min)).toEqual([1440, 120, 10]);
  });

  it('empty offsets => nothing to do', () => {
    const p = planReminders({ targetAt: at(500), offsetsMin: [], now: NOW });
    expect(p.schedule).toEqual([]);
    expect(p.skipped).toEqual([]);
  });

  it('accepts Date/number inputs and throws on invalid date', () => {
    const p = planReminders({ targetAt: new Date(NOW + 600_000_000), now: new Date(NOW) });
    expect(p.schedule).toHaveLength(1);
    expect(() => planReminders({ targetAt: 'nope', now: NOW })).toThrow();
  });

  it('event kind uses start wording', () => {
    expect(planReminders({ targetAt: at(30), kind: 'start', now: NOW }).remainingText).toBe('30분 뒤 시작해요');
  });
});

describe('formatRemaining / formatDurationKo', () => {
  const m = (n: number) => n * 60_000;
  it.each([
    [m(1), '1분 뒤 마감이에요'],
    [m(59), '59분 뒤 마감이에요'],
    [m(60), '1시간 뒤 마감이에요'],
    [m(90), '1시간 30분 뒤 마감이에요'],
    [m(24 * 60), '1일 뒤 마감이에요'],
    [m(25 * 60 + 30), '1일 1시간 뒤 마감이에요'],
    [30_000, '곧 마감이에요'],
    [0, '이미 마감이 지났어요'],
    [-1, '이미 마감이 지났어요'],
  ])('due %i ms -> %s', (ms, text) => {
    expect(formatRemaining(ms, 'due')).toBe(text);
  });
  it('start wording for edge cases', () => {
    expect(formatRemaining(30_000, 'start')).toBe('곧 시작해요');
    expect(formatRemaining(-1, 'start')).toBe('이미 시작했어요');
  });
  it('rounds minutes down', () => {
    expect(formatRemaining(m(59) + 59_000)).toBe('59분 뒤 마감이에요');
  });
  it('formatDurationKo', () => {
    expect(formatDurationKo(0)).toBe('0분');
    expect(formatDurationKo(120)).toBe('2시간');
    expect(formatDurationKo(2880)).toBe('2일');
  });
});

describe('helpers', () => {
  it('reminderOffsetLabel', () => {
    expect(reminderOffsetLabel(120)).toBe('2시간 전');
    expect(reminderOffsetLabel(0)).toBe('정각');
    expect(reminderOffsetLabel(10)).toBe('10분 전');
  });
  it('offsetFromInput (NOTI-8)', () => {
    expect(offsetFromInput(2, 'hour')).toBe(120);
    expect(offsetFromInput(1, 'day')).toBe(1440);
    expect(offsetFromInput(15, 'minute')).toBe(15);
    expect(offsetFromInput(-1, 'minute')).toBeNull();
    expect(offsetFromInput(1.5, 'hour')).toBeNull();
    expect(offsetFromInput(1000, 'day')).toBeNull();
  });
  it('canAddReminder', () => {
    expect(canAddReminder(4)).toBe(true);
    expect(canAddReminder(5)).toBe(false);
  });
});
