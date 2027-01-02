import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Lets clicks through to what is behind the window, or takes them. The window gets no pointer events while it lets
 * them through, so the caller has to know where the pointer is by other means (see `watchPointer`).
 */
export function createClickThrough(): { set(through: boolean): void } {
  const appWindow = getCurrentWindow();
  let is = false;
  let wanted = false;
  let busy = false;
  let broken = false;
  const send = () => {
    if (busy || broken || is === wanted) return;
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
