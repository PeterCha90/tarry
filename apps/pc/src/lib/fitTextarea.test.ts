import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitTextarea } from './fitTextarea';

const measured = (value: number) => vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(value);
afterEach(() => vi.restoreAllMocks());

describe('fitTextarea', () => {
  it('is as tall as its text and cannot scroll while the text fits: no scrollbars at a zoomed window size', () => {
    measured(34);
    const el = document.createElement('textarea');
    fitTextarea(el, 180);
    expect(el.style.height).toBe('34px');
    expect(el.style.overflowY).toBe('hidden');
  });

  it('stops growing at the limit and scrolls from there', () => {
    measured(400);
    const el = document.createElement('textarea');
    fitTextarea(el, 180);
    expect(el.style.height).toBe('180px');
    expect(el.style.overflowY).toBe('auto');
  });

  it('goes back to not scrolling once the text fits again', () => {
    const el = document.createElement('textarea');
    measured(400);
    fitTextarea(el, 180);
    vi.restoreAllMocks();
    measured(56);
    fitTextarea(el, 180);
    expect(el.style.height).toBe('56px');
    expect(el.style.overflowY).toBe('hidden');
  });

  it('a hidden box (nothing to measure) keeps its one-row default', () => {
    measured(0);
    const el = document.createElement('textarea');
    fitTextarea(el, 180);
    expect(el.style.height).toBe('auto');
  });
});
