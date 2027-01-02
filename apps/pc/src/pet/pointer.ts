import { cursorPosition, getCurrentWindow } from '@tauri-apps/api/window';
import { repeatWhileSeen } from './whileSeen';

/** About 30 times a second. */
const EVERY_MS = 32;
/** The scale of the screen is asked for again this often, in ms. It hardly ever changes. */
const SCALE_MS = 3000;
/**
 * So many questions in a row without an answer and the pointer counts as lost: about 10 seconds of asking, so that a
 * moment in which the system will not say (another desktop, a permission prompt) is not taken for it.
 */
export const LOST_AFTER = 300;

/**
 * Where the pointer is on the screen, in px, or null. Asks the system, since a pointer outside of the small window
 * sends it no events. A question that fails leaves the place unknown and is asked again. `onFail` is told when it has
 * failed `LOST_AFTER` times in a row.
 */
export function watchPointer(onFail: (error: unknown) => void = () => {}): { read(): { x: number; y: number } | null; stop(): void } {
  let at: { x: number; y: number } | null = null;
  let scale = 1;
  let scaleAsked = -Infinity;
  let failed = false;
  let inARow = 0;

  const ask = async () => {
    if (performance.now() - scaleAsked > SCALE_MS) {
      scaleAsked = performance.now();
      // The page's own scale is the window's, where the window does not say.
      scale = await Promise.resolve()
        .then(() => getCurrentWindow().scaleFactor())
        .catch(() => window.devicePixelRatio || 1);
    }
    try {
      const { x, y } = await cursorPosition();
      at = { x: x / scale, y: y / scale };
      inARow = 0;
    } catch (e) {
      at = null;
      if (!failed) console.error('the pet cannot see the pointer', e);
      failed = true;
      if (++inARow === LOST_AFTER) onFail(e);
    }
  };
  const stop = repeatWhileSeen(ask, () => EVERY_MS);

  return { read: () => at, stop };
}
