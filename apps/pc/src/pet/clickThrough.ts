import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Lets clicks through to what is behind the window, or takes them. The window gets no pointer events while it lets
 * them through, so the caller has to know where the pointer is by other means (see `watchPointer`).
 */
export function createClickThrough(): { set(through: boolean): void } {
  const appWindow = getCurrentWindow();
  // Not known at first: the page may have left the window either way, so that the first `set` is always sent.
  let is: boolean | null = null;
  let wanted: boolean | null = null;
  let busy = false;
  let broken = false;
  const send = () => {
    if (busy || broken || wanted === null || is === wanted) return;
    const next = wanted;
    busy = true;
    appWindow
      .setIgnoreCursorEvents(next)
      .then(() => (is = next))
      .catch((e: unknown) => {
        broken = true;
        console.error('the empty part of the pet window takes clicks', e);
      })
      .finally(() => {
        busy = false;
        send();
      });
  };
  return {
    set(through) {
      wanted = through;
      send();
    },
  };
}
