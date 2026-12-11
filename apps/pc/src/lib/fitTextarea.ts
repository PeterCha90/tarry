/**
 * Makes a text box as tall as its text, up to `maxPx`. It scrolls only once the text is taller than that.
 *
 * Below the limit the box hides its overflow instead of leaving it on "auto": the measured height is a whole
 * number, and at a zoomed window size the text can be a fraction of a pixel taller than that, which was enough
 * to draw scrollbars in an empty box.
 *
 * A hidden box has nothing to measure (its scroll height reads 0): it keeps its one-row default.
 */
export function fitTextarea(el: HTMLTextAreaElement, maxPx: number): void {
  el.style.overflowY = 'hidden';
  el.style.height = 'auto';
  const h = el.scrollHeight;
  if (h <= 0) return;
  el.style.height = `${Math.min(h, maxPx)}px`;
  if (h > maxPx) el.style.overflowY = 'auto';
}
