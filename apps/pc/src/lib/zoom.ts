/** Sizes the whole window can be shown at; Cmd/Ctrl with + and - walk this list, 0 goes back to 1. */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
export const ZOOM_KEY = 'tarry.pc.zoom';

/** The size chosen last time on this machine; anything that is not one of the steps counts as normal size. */
export function readZoom(): number {
  try {
    const v = Number(localStorage.getItem(ZOOM_KEY));
    return (ZOOM_STEPS as readonly number[]).includes(v) ? v : 1;
  } catch {
    return 1;
  }
}

export function storeZoom(factor: number): void {
  try {
    if (factor === 1) localStorage.removeItem(ZOOM_KEY);
    else localStorage.setItem(ZOOM_KEY, String(factor));
  } catch {
    /* ignore */
  }
}

/** One step bigger or smaller, stopping at the ends of the list. */
export function stepZoom(current: number, dir: 1 | -1): number {
  const i = (ZOOM_STEPS as readonly number[]).indexOf(current);
  const at = i < 0 ? ZOOM_STEPS.indexOf(1) : i;
  return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, at + dir))]!;
}

export type ZoomAction = 'in' | 'out' | 'reset';

/** Cmd (macOS) or Ctrl with + / = makes it bigger, with - smaller, with 0 normal. Anything else: null. */
export function zoomAction(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey'>): ZoomAction | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  // the physical key as well: with a Korean keyboard layout active the reported character can differ
  if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') return 'in';
  if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') return 'out';
  if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') return 'reset';
  return null;
}

/** True while the caret is in a field: the shortcut stays out of the way of typing. */
export function isTypingTarget(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}
