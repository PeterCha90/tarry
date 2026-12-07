export interface ThumbGeometry {
  /** false when the content fits: no thumb at all */
  scrollable: boolean;
  height: number;
  top: number;
}

/**
 * Size and position of an overlay scrollbar thumb inside a rail of `railPx`.
 * `minPx` keeps the thumb grabbable on very long lists.
 */
export function thumbGeometry(scrollHeight: number, clientHeight: number, scrollTop: number, railPx: number, minPx = 32): ThumbGeometry {
  const range = scrollHeight - clientHeight;
  if (range <= 1 || railPx <= 0) return { scrollable: false, height: 0, top: 0 };
  const height = Math.min(railPx, Math.max(minPx, (railPx * clientHeight) / scrollHeight));
  const progress = Math.min(1, Math.max(0, scrollTop / range));
  return { scrollable: true, height, top: (railPx - height) * progress };
}

/** scrollTop for a thumb dragged by `dy` pixels from where the drag started. */
export function scrollTopForDrag(startScrollTop: number, dy: number, scrollHeight: number, clientHeight: number, railPx: number, thumbPx: number): number {
  const range = scrollHeight - clientHeight;
  const free = railPx - thumbPx;
  if (range <= 0 || free <= 0) return startScrollTop;
  return Math.min(range, Math.max(0, startScrollTop + (dy * range) / free));
}
