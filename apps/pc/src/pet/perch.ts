// Where the dog can stand on other apps' windows. All numbers are logical screen points, y grows downward.

// `own`: Tarry's own window, which is kept off and never stood on.
export type Rect = { id: number; x: number; y: number; width: number; height: number; own?: boolean };
// A stretch of a window's top edge that is actually visible and wide enough to stand on.
export type Perch = { windowId: number; left: number; right: number; y: number };

export const PERCH_SNAP = 24; // drop within this many points above or below an edge to stand on it
export const PERCH_MIN_WIDTH_RATIO = 2; // a perch must be at least this many dog widths wide

// A dog on such a window would stand above the screen.
function coversScreen(w: Rect, screen: Rect): boolean {
  return (
    w.x <= screen.x &&
    w.y <= screen.y &&
    w.x + w.width >= screen.x + screen.width &&
    w.y + w.height >= screen.y + screen.height
  );
}

// windows: front to back, as the Rust command returns them. screen: the visible work area.
export function findPerches(windows: Rect[], screen: Rect, dogWidth: number): Perch[] {
  const minWidth = PERCH_MIN_WIDTH_RATIO * dogWidth;
  const own = windows.filter((w) => w.own);
  return windows.flatMap((w, depth) => {
    const y = w.y;
    if (w.own || y < screen.y || y > screen.y + screen.height || coversScreen(w, screen)) return [];
    let stretches: [number, number][] = [
      [Math.max(w.x, screen.x), Math.min(w.x + w.width, screen.x + screen.width)],
    ];
    // What hides the edge, and any window of Tarry's the dog's body would be in front of, above it.
    const inTheWay = [
      ...windows.slice(0, depth).filter((front) => y >= front.y && y < front.y + front.height),
      ...own.filter((o) => o.y < y && o.y + o.height > y - dogWidth),
    ];
    for (const front of inTheWay) {
      stretches = stretches.flatMap(([left, right]): [number, number][] => [
        [left, Math.min(right, front.x)],
        [Math.max(left, front.x + front.width), right],
      ]);
    }
    return stretches
      .filter(([left, right]) => right - left >= minWidth)
      .map(([left, right]) => ({ windowId: w.id, left, right, y }));
  });
}

const spans = (p: Perch, x: number) => p.left <= x && x <= p.right;

// Where a dog released with its feet at (x, feetY) ends up.
export function landingFor(
  perches: Perch[],
  x: number,
  feetY: number,
  floorY: number,
): { y: number; perch: Perch | null; falls: boolean } {
  const under = perches.filter((p) => spans(p, x));

  const [near] = under
    .filter((p) => Math.abs(p.y - feetY) <= PERCH_SNAP)
    .sort((a, b) => Math.abs(a.y - feetY) - Math.abs(b.y - feetY));
  if (near) return { y: near.y, perch: near, falls: false };

  const [below] = under.filter((p) => p.y > feetY).sort((a, b) => a.y - b.y);
  if (below) return { y: below.y, perch: below, falls: true };

  return { y: floorY, perch: null, falls: Math.abs(feetY - floorY) > 1 };
}

// The stretch still holding the dog, as it is now, or null when nothing does.
export function currentPerch(
  prev: Perch,
  windows: Rect[],
  screen: Rect,
  dogX: number,
  dogWidth: number,
): Perch | null {
  const perches = findPerches(windows, screen, dogWidth);
  return perches.find((p) => p.windowId === prev.windowId && spans(p, dogX)) ?? null;
}

// Walking range for the dog's centre that keeps the whole dog over the edge.
export function walkRange(perch: Perch, dogWidth: number): { min: number; max: number } {
  return { min: perch.left + dogWidth / 2, max: perch.right - dogWidth / 2 };
}
