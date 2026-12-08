import { afterEach, describe, expect, it, vi } from 'vitest';
import { installWindowFocus, onAppFocus } from '../data/appFocus';
import { decideTheme } from './ThemeProvider';

describe('decideTheme', () => {
  it('a choice that never reached the account wins and is pushed', () => {
    expect(decideTheme({ local: 'dark', pending: true, remote: 'light' })).toEqual({ apply: 'dark', push: true });
  });
  it('otherwise the account value (set on another device) wins', () => {
    expect(decideTheme({ local: 'light', pending: false, remote: 'dark' })).toEqual({ apply: 'dark', push: false });
  });
  it('an account without a theme takes an explicit local choice, but not System', () => {
    expect(decideTheme({ local: 'dark', pending: false, remote: null })).toEqual({ apply: 'dark', push: true });
    expect(decideTheme({ local: 'system', pending: false, remote: null })).toEqual({ apply: 'system', push: false });
  });
});

describe('app focus', () => {
  let off: (() => void) | null = null;
  afterEach(() => off?.());

  it('fires when the window comes back to the front after losing focus', () => {
    installWindowFocus();
    const cb = vi.fn();
    off = onAppFocus(cb);
    window.dispatchEvent(new Event('blur'));
    expect(cb).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('focus'));
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
