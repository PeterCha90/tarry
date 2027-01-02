import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClickThrough, RETRIES, RETRY_MS } from './clickThrough';

const sent = vi.hoisted(() => [] as boolean[]);
const window_ = vi.hoisted(() => ({ rejects: 0 }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setIgnoreCursorEvents: async (on: boolean) => {
      sent.push(on);
      if (window_.rejects-- > 0) throw new Error('refused');
    },
  }),
}));

describe('letting clicks through', () => {
  it('does not know how the window is at first, so that whatever is asked first is sent', async () => {
    for (const first of [false, true]) {
      sent.length = 0;
      const through = createClickThrough();
      expect(sent).toEqual([]);
      through.set(first);
      await Promise.resolve();
      expect(sent).toEqual([first]);
    }
  });

  it('then sends only what changes', async () => {
    sent.length = 0;
    const through = createClickThrough();
    for (const on of [true, true, false, false]) {
      through.set(on);
      await new Promise((r) => setTimeout(r));
    }
    expect(sent).toEqual([true, false]);
  });
});

describe('a window that refuses', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sent.length = 0;
    window_.rejects = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('is asked again a little later, for what is wanted by then', async () => {
    const failed = vi.fn();
    const through = createClickThrough(failed);
    window_.rejects = 1;
    through.set(false);
    await wait(0);
    through.set(true);
    expect(sent).toEqual([false]);
    await wait(RETRY_MS);
    expect(sent).toEqual([false, true]);
    expect(failed).not.toHaveBeenCalled();
  });

  it('is asked again also when nothing new is wanted', async () => {
    const through = createClickThrough();
    window_.rejects = RETRIES;
    through.set(true);
    await wait(RETRY_MS * RETRIES);
    expect(sent).toEqual(Array(RETRIES + 1).fill(true));
  });

  it('fails once when it goes on refusing, and still sends what is asked for later', async () => {
    const failed = vi.fn();
    const through = createClickThrough(failed);
    window_.rejects = Infinity;
    through.set(false);
    await wait(RETRY_MS * 10);
    expect(sent).toHaveLength(RETRIES + 1);
    expect(failed).toHaveBeenCalledTimes(1);
    through.set(true);
    await wait(RETRY_MS * 10);
    expect(sent).toHaveLength(RETRIES + 2);
    expect(sent.at(-1)).toBe(true);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});
