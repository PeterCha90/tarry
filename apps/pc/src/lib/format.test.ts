import { describe, expect, it } from 'vitest';
import { defaultDueDate, defaultDueTime } from './format';

describe('due defaults', () => {
  it('a date picked without a time gets the next full hour, staying on that day', () => {
    expect(defaultDueTime(new Date(2031, 4, 6, 13, 38))).toBe('14:00');
    expect(defaultDueTime(new Date(2031, 4, 6, 8, 0))).toBe('09:00');
    expect(defaultDueTime(new Date(2031, 4, 6, 23, 30))).toBe('23:00');
  });

  it('a time picked without a date means today, or tomorrow once it has passed', () => {
    const now = new Date(2031, 4, 31, 13, 38);
    expect(defaultDueDate('18:00', now)).toBe('2031-05-31');
    expect(defaultDueDate('09:30', now)).toBe('2031-06-01');
    expect(defaultDueDate('13:38', now)).toBe('2031-06-01');
  });
});
