import { getCurrentWindow } from '@tauri-apps/api/window';

/** How often a refused change is asked for again, and how much later each time, in ms. */
export const RETRIES = 3;
export const RETRY_MS = 200;

/**
 * Lets clicks through to what is behind the window, or takes them. The window gets no pointer events while it lets
 * them through, so the caller has to know where the pointer is by other means (see `watchPointer`). `onFail` is told,
 * once, when the window goes on refusing; a later `set` is still tried.
 */
export function createClickThrough(onFail: (error: unknown) => void = () => {}): { set(through: boolean): void } {
  const appWindow = getCurrentWindow();
  // Not known at first, or after a refusal: the window may be either way, so that the next `set` is always sent.
  let is: boolean | null = null;
  let wanted: boolean | null = null;
  let busy = false;
  let refused = 0;
  const send = () => {
    if (busy || wanted === null || is === wanted) return;
    const next = wanted;
    busy = true;
    const again = () => {
      busy = false;
      send();
    };
    appWindow.setIgnoreCursorEvents(next).then(
      () => {
        is = next;
        refused = 0;
        again();
      },
      (e: unknown) => {
        is = null;
        if (refused === 0) console.error('cannot set whether the pet window takes clicks', e);
        refused++;
        if (refused <= RETRIES) return void setTimeout(again, RETRY_MS);
        // Not at once again: the next `set` is the next try.
        busy = false;
        if (refused === RETRIES + 1) onFail(e);
      },
    );
  };
  return {
    set(through) {
      wanted = through;
      send();
    },
  };
}
