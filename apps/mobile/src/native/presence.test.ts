import { createPresenceBeat } from './presence';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('createPresenceBeat', () => {
  it('beats right away and then once per interval, and stops when switched off', () => {
    const beat = jest.fn(async () => undefined);
    const p = createPresenceBeat(beat, 30_000);
    expect(beat).not.toHaveBeenCalled();
    p.set(true);
    p.set(true);
    expect(beat).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(90_000);
    expect(beat).toHaveBeenCalledTimes(4);
    // the app went to the background
    p.set(false);
    jest.advanceTimersByTime(90_000);
    expect(beat).toHaveBeenCalledTimes(4);
    // and came back: it says so at once
    p.set(true);
    expect(beat).toHaveBeenCalledTimes(5);
  });

  it('a beat that fails does not stop the next one', async () => {
    const beat = jest.fn(async () => {
      throw new Error('offline');
    });
    const p = createPresenceBeat(beat, 30_000);
    p.set(true);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(beat).toHaveBeenCalledTimes(2);
  });
});
