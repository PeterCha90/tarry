import { LogicalPosition } from '@tauri-apps/api/dpi';
import { getCurrentWindow } from '@tauri-apps/api/window';

/** Moves the pet window, one request at a time. macOS puts windows on whole points only, so less is not sent. */
export function createWindowPlacer(): { place(x: number, y: number): void; forget(): void; readonly at: { x: number; y: number } | null } {
  const appWindow = getCurrentWindow();
  let at: { x: number; y: number } | null = null;
  let moving = false;
  return {
    place(x, y) {
      const next = { x: Math.round(x), y: Math.round(y) };
      if (moving || (at && next.x === at.x && next.y === at.y)) return;
      at = next;
      moving = true;
      void appWindow
        .setPosition(new LogicalPosition(next.x, next.y))
        .catch((e: unknown) => console.error('cannot move the pet window', e))
        .finally(() => (moving = false));
    },
    /** The window was moved by other means: the next place is sent whatever it is. */
    forget() {
      at = null;
    },
    get at() {
      return at;
    },
  };
}
