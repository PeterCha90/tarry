import { invoke } from '@tauri-apps/api/core';
import type { Rect } from './perch';
import { repeatWhileSeen } from './whileSeen';

/** Four times a second, and 30 times while the dog stands on one and has to go along with it. */
const EVERY_MS = { usual: 250, perched: 32 };

/**
 * Tells where the windows are, front to back, and where they were the time before: other apps', and Tarry's own,
 * marked `own`. Empty where that is not known.
 */
export function watchWindows(perched: () => boolean, onWindows: (windows: Rect[], before: Rect[]) => void): () => void {
  let before: Rect[] = [];
  let failed = false;
  return repeatWhileSeen(
    async () => {
      try {
        const windows = await invoke<Rect[]>('pet_window_rects');
        onWindows(windows, before);
        before = windows;
      } catch (e) {
        if (!failed) console.error('the pet cannot see other windows', e);
        failed = true;
      }
    },
    () => (perched() ? EVERY_MS.perched : EVERY_MS.usual),
  );
}
