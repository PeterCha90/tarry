import { focusManager } from '@tanstack/react-query';

let installed = false;

/**
 * React Query only treats `visibilitychange` as "focus", and a desktop window that merely loses and regains
 * focus (the user switched to another app, or to the phone) never fires it. Feed window focus/blur in too, so
 * everything changed on another device (dog, name, reminder defaults, calendars...) is re-read the moment the
 * user comes back to the PC. Stale queries refetch on that signal (staleTime 15 s).
 */
export function installWindowFocus(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  focusManager.setEventListener((handleFocus) => {
    const onFocus = () => handleFocus(true);
    const onBlur = () => handleFocus(false);
    const onVisibility = () => handleFocus(document.visibilityState === 'visible');
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });
}

/** Calls `cb` every time the app comes back to the front. Returns the unsubscribe function. */
export function onAppFocus(cb: () => void): () => void {
  return focusManager.subscribe((focused) => {
    if (focused) cb();
  });
}
