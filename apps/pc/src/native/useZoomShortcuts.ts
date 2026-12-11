import { useEffect } from 'react';
import { useNative } from '../data/provider';
import { isTypingTarget, readZoom, stepZoom, storeZoom, zoomAction } from '../lib/zoom';

/**
 * Mount once under the providers: Cmd/Ctrl with + and - make the whole window bigger and smaller, 0 puts it back.
 * Nothing happens while a field has the caret. The size is remembered on this machine.
 */
export function useZoomShortcuts(): void {
  const native = useNative();
  useEffect(() => {
    let zoom = readZoom();
    const apply = (next: number) => {
      zoom = next;
      storeZoom(next);
      native.setZoom(next).catch((e: unknown) => console.warn('[zoom]', e));
    };
    if (zoom !== 1) native.setZoom(zoom).catch((e: unknown) => console.warn('[zoom]', e));
    const onKey = (e: KeyboardEvent) => {
      const action = zoomAction(e);
      if (!action || isTypingTarget(document.activeElement)) return;
      e.preventDefault();
      const next = action === 'reset' ? 1 : stepZoom(zoom, action === 'in' ? 1 : -1);
      if (next !== zoom) apply(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [native]);
}
