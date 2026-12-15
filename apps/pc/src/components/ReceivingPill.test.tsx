import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { receiving } from '../lib/receiving';
import { ToastProvider } from './ui';

describe('receiving pill', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    receiving.getSnapshot().forEach((f) => receiving.end(f.id));
    vi.useRealTimers();
  });

  it('shows a slow fetch with its name and progress, and goes away when it ends', () => {
    render(<ToastProvider>{null}</ToastProvider>);
    act(() => receiving.start('t1', 'report.pdf', 200));
    // a fetch that is quick never shows
    expect(screen.queryByRole('progressbar')).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    act(() => receiving.progress('t1', 200, 200));
    act(() => receiving.progress('t1', 50, 200));
    act(() => void vi.advanceTimersByTime(200));
    act(() => receiving.progress('t1', 100, 200));
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAccessibleName('파일 받는 중 · report.pdf');
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    act(() => receiving.end('t1'));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('counts the files when several arrive together', () => {
    render(<ToastProvider>{null}</ToastProvider>);
    act(() => {
      receiving.start('a', 'a.zip', 100);
      receiving.start('b', '', 300);
    });
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.getByRole('progressbar')).toHaveAccessibleName('파일 2개 받는 중');
  });
});
