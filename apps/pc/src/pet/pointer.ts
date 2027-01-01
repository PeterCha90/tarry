import { cursorPosition, getCurrentWindow } from '@tauri-apps/api/window';
import { repeatWhileSeen } from './whileSeen';

/** About 30 times a second. */
const EVERY_MS = 32;
/** The scale of the screen is asked for again this often, in ms. It hardly ever changes. */
const SCALE_MS = 3000;

/**
 * Where the pointer is on the screen, in px, or null. Asks the system, since a pointer outside of the small window
 * sends it no events. Without the permission for that (`core:window:allow-cursor-position`) only a pointer over the
 * window is known.
 */
export function watchPointer(windowAt: () => { x: number; y: number } | null): { read(): { x: number; y: number } | null; stop(): void } {
  let at: { x: number; y: number } | null = null;
  let scale = 1;
  let scaleAsked = -Infinity;
  const inside = (e: PointerEvent) => {
    const corner = windowAt();
    at = corner && { x: corner.x + e.clientX, y: corner.y + e.clientY };
  };
  const outside = () => (at = null);

  const ask = async () => {
    try {
      if (performance.now() - scaleAsked > SCALE_MS) {
        scaleAsked = performance.now();
        scale = await getCurrentWindow().scaleFactor();
      }
      const { x, y } = await cursorPosition();
      at = { x: x / scale, y: y / scale };
    } catch {
      stopAsking();
      at = null;
      window.addEventListener('pointermove', inside);
      document.documentElement.addEventListener('pointerleave', outside);
    }
  };
  const stopAsking = repeatWhileSeen(() => Promise.resolve().then(ask), () => EVERY_MS);

  return {
    read: () => at,
    stop() {
      stopAsking();
      window.removeEventListener('pointermove', inside);
      document.documentElement.removeEventListener('pointerleave', outside);
    },
  };
}
