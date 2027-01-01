import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { repeatWhileSeen } from './whileSeen';

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const show = (seen: boolean) => {
  hidden = !seen;
  document.dispatchEvent(new Event('visibilitychange'));
};

it('asks at its pace, not while hidden, and not after it was stopped', async () => {
  const ask = vi.fn(() => Promise.resolve());
  const stop = repeatWhileSeen(ask, () => 100);
  await vi.advanceTimersByTimeAsync(350);
  expect(ask).toHaveBeenCalledTimes(4);
  show(false);
  await vi.advanceTimersByTimeAsync(1000);
  const before = ask.mock.calls.length;
  expect(before).toBeLessThanOrEqual(5);
  show(true);
  await vi.advanceTimersByTimeAsync(150);
  expect(ask.mock.calls.length).toBe(before + 2);
  stop();
  await vi.advanceTimersByTimeAsync(1000);
  expect(ask.mock.calls.length).toBe(before + 2);
});
