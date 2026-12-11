import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserNative } from '../native/bridge';
import { ZOOM_KEY } from '../lib/zoom';
import { renderWithProviders } from '../test/render';
import { useZoomShortcuts } from './useZoomShortcuts';

function Host() {
  useZoomShortcuts();
  return <textarea aria-label="메시지" />;
}

const setup = () => {
  const onZoom = vi.fn();
  renderWithProviders(<Host />, { native: createBrowserNative({ onZoom }) });
  return onZoom;
};

describe('zoom shortcuts', () => {
  beforeEach(() => localStorage.clear());

  it('Cmd + = makes the window bigger, Cmd + - smaller, Cmd + 0 normal, and the size is remembered', () => {
    const onZoom = setup();
    expect(onZoom).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: '=', code: 'Equal', metaKey: true });
    expect(onZoom).toHaveBeenLastCalledWith(1.1);
    expect(localStorage.getItem(ZOOM_KEY)).toBe('1.1');
    fireEvent.keyDown(window, { key: '-', code: 'Minus', ctrlKey: true });
    fireEvent.keyDown(window, { key: '-', code: 'Minus', ctrlKey: true });
    expect(onZoom).toHaveBeenLastCalledWith(0.9);
    fireEvent.keyDown(window, { key: '0', code: 'Digit0', metaKey: true });
    expect(onZoom).toHaveBeenLastCalledWith(1);
    expect(localStorage.getItem(ZOOM_KEY)).toBeNull();
  });

  it('does nothing while a field has the caret', () => {
    const onZoom = setup();
    screen.getByRole('textbox', { name: '메시지' }).focus();
    fireEvent.keyDown(window, { key: '=', code: 'Equal', metaKey: true });
    expect(onZoom).not.toHaveBeenCalled();
  });

  it('the size from last time is applied when the app starts', () => {
    localStorage.setItem(ZOOM_KEY, '1.5');
    const onZoom = setup();
    expect(onZoom).toHaveBeenCalledWith(1.5);
  });
});
