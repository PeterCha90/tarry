import { cursorPosition, getCurrentWindow } from '@tauri-apps/api/window';

/** Near the window it has to be known well, for clicks: see `createClickThrough`. */
const EVERY_MS = { near: 33, far: 100 };
const NEAR_PX = 120;

/**
 * Where the pointer is, in px from the top left of this window, or null. Asks the system, since a pointer next to
 * the small window sends it no events. Without the permission for that (`core:window:allow-cursor-position`) only a
 * pointer over the window is known.
 */
export function watchPointer(windowAt: () => { x: number; y: number } | null): { read(): { x: number; y: number } | null; stop(): void } {
  let at: { x: number; y: number } | null = null;
  const inside = (e: PointerEvent) => (at = { x: e.clientX, y: e.clientY });
  const outside = () => (at = null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const ask = async () => {
    const [{ x, y }, scale] = await Promise.all([cursorPosition(), getCurrentWindow().scaleFactor()]);
    const corner = windowAt();
    at = corner && { x: x / scale - corner.x, y: y / scale - corner.y };
    const near = at && Math.max(-at.x, -at.y, at.x - window.innerWidth, at.y - window.innerHeight) < NEAR_PX;
    if (!stopped) timer = setTimeout(() => void ask().catch(fallBack), near ? EVERY_MS.near : EVERY_MS.far);
  };
  const fallBack = () => {
    if (stopped) return;
    at = null;
    window.addEventListener('pointermove', inside);
    document.documentElement.addEventListener('pointerleave', outside);
  };
  void ask().catch(fallBack);

  return {
    read: () => at,
    stop() {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('pointermove', inside);
      document.documentElement.removeEventListener('pointerleave', outside);
    },
  };
}
