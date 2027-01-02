import { describe, expect, it } from 'vitest';
import { PERCH_SNAP, currentPerch, findPerches, landingFor, walkRange, type Perch, type Rect } from './perch';

const screen: Rect = { id: 0, x: 0, y: 25, width: 1000, height: 775 };
const DOG = 100;
const win = (id: number, x: number, y: number, width: number, height: number): Rect => ({ id, x, y, width, height });
const perch = (windowId: number, left: number, right: number, y: number): Perch => ({ windowId, left, right, y });

describe('findPerches', () => {
  it('has none without windows', () => {
    expect(findPerches([], screen, DOG)).toEqual([]);
  });

  it('is the top edge of a lone window', () => {
    expect(findPerches([win(1, 100, 300, 400, 200)], screen, DOG)).toEqual([perch(1, 100, 500, 300)]);
  });

  it('clips a window partly off screen to its sides', () => {
    const windows = [win(1, -100, 300, 400, 200), win(2, 700, 600, 500, 400)];
    expect(findPerches(windows, screen, DOG)).toEqual([perch(1, 0, 300, 300), perch(2, 700, 1000, 600)]);
  });

  it('ignores edges above or below the work area', () => {
    const windows = [win(1, 100, 10, 400, 200), win(2, 100, 801, 400, 200)];
    expect(findPerches(windows, screen, DOG)).toEqual([]);
  });

  it('ignores a window that covers the whole screen', () => {
    expect(findPerches([win(1, 0, 25, 1000, 775)], screen, DOG)).toEqual([]);
  });

  it('wants two dog widths', () => {
    expect(findPerches([win(1, 0, 300, 200, 100)], screen, DOG)).toHaveLength(1);
    expect(findPerches([win(1, 0, 300, 199, 100)], screen, DOG)).toEqual([]);
  });

  it('splits an edge around a window in front and drops the narrow side', () => {
    const front = win(1, 450, 200, 300, 200);
    const back = win(2, 100, 300, 800, 300); // visible: 100..450 and 750..900
    expect(findPerches([front, back], screen, DOG)).toEqual([perch(1, 450, 750, 200), perch(2, 100, 450, 300)]);
  });

  it('can yield two perches from one window', () => {
    const front = win(1, 400, 200, 100, 200);
    const back = win(2, 100, 300, 800, 300);
    expect(findPerches([front, back], screen, DOG)).toEqual([perch(2, 100, 400, 300), perch(2, 500, 900, 300)]);
  });

  it('is not hidden by a window behind it', () => {
    const front = win(1, 100, 300, 400, 200);
    const behind = win(2, 0, 200, 1000, 400);
    expect(findPerches([front, behind], screen, DOG)).toContainEqual(perch(1, 100, 500, 300));
  });

  it('has none for a fully covered window', () => {
    const front = win(1, 100, 200, 600, 400);
    const back = win(2, 200, 300, 300, 100);
    expect(findPerches([front, back], screen, DOG)).toEqual([perch(1, 100, 700, 200)]);
  });

  it('is not hidden by a front window that misses the edge height', () => {
    const above = win(1, 0, 100, 900, 200); // ends exactly at y 300
    const back = win(2, 100, 300, 400, 200);
    expect(findPerches([above, back], screen, DOG)).toContainEqual(perch(2, 100, 500, 300));
  });
});

describe('landingFor', () => {
  const floor = 800;
  const high = perch(1, 100, 500, 300);
  const low = perch(2, 100, 500, 500);
  const perches = [low, high];

  it('snaps up or down to an edge, including at exactly the snap distance', () => {
    for (const feet of [300 - PERCH_SNAP, 300, 300 + PERCH_SNAP]) {
      expect(landingFor(perches, 200, feet, floor)).toEqual({ y: 300, perch: high, falls: false });
    }
  });

  it('falls past an edge just outside the snap distance', () => {
    expect(landingFor(perches, 200, 300 + PERCH_SNAP + 1, floor)).toEqual({ y: 500, perch: low, falls: true });
    expect(landingFor(perches, 200, 300 - PERCH_SNAP - 1, floor)).toEqual({ y: 300, perch: high, falls: true });
  });

  it('takes the nearest of two close edges', () => {
    const close = perch(3, 100, 500, 330);
    expect(landingFor([high, close], 200, 320, floor).perch).toBe(close);
  });

  it('counts the ends of a stretch', () => {
    expect(landingFor(perches, 100, 300, floor).perch).toBe(high);
    expect(landingFor(perches, 500, 300, floor).perch).toBe(high);
    expect(landingFor(perches, 501, 300, floor)).toEqual({ y: floor, perch: null, falls: true });
  });

  it('is not falling when already on the floor', () => {
    expect(landingFor([], 200, floor - 1, floor)).toEqual({ y: floor, perch: null, falls: false });
    expect(landingFor([], 200, floor - 2, floor).falls).toBe(true);
  });
});

describe('currentPerch', () => {
  const prev = perch(1, 100, 500, 300);
  const now = (windows: Rect[], x = 300) => currentPerch(prev, windows, screen, x, DOG);

  it('follows a moved window', () => {
    expect(now([win(1, 150, 340, 400, 200)])).toEqual(perch(1, 150, 550, 340));
  });

  it('is gone when the window narrows away from the dog', () => {
    expect(now([win(1, 100, 300, 250, 200)], 400)).toBeNull();
  });

  it('is gone when the stretch becomes too narrow', () => {
    expect(now([win(1, 250, 300, 150, 200)])).toBeNull();
  });

  it('is gone when the window closes', () => {
    expect(now([])).toBeNull();
    expect(now([win(2, 100, 300, 400, 200)])).toBeNull();
  });

  it('is gone when a window comes over the dog', () => {
    expect(now([win(2, 250, 200, 100, 200), win(1, 100, 300, 800, 200)])).toBeNull();
  });

  it('picks the stretch under the dog', () => {
    const windows = [win(2, 400, 200, 100, 200), win(1, 100, 300, 800, 200)];
    expect(now(windows, 600)).toEqual(perch(1, 500, 900, 300));
    expect(now(windows, 400)).toEqual(perch(1, 100, 400, 300));
  });
});

describe('walkRange', () => {
  it('keeps the whole dog over the edge', () => {
    expect(walkRange(perch(1, 100, 500, 300), DOG)).toEqual({ min: 150, max: 450 });
  });
});

describe('Tarry’s own window', () => {
  const screen: Rect = { id: 0, x: 0, y: 0, width: 1600, height: 900 };
  const own = { id: 1, x: 0, y: 100, width: 1000, height: 700, own: true };
  const behind = { id: 2, x: 0, y: 400, width: 1000, height: 300 };
  const beside = { id: 3, x: 1100, y: 400, width: 500, height: 300 };

  it('is never stood on, and nothing is stood on in front of it', () => {
    expect(findPerches([own, behind, beside], screen, 170).map((p) => p.windowId)).toEqual([3]);
    // In front, but the dog would stand before Tarry.
    expect(findPerches([behind, own], screen, 170)).toEqual([]);
  });

  it('keeps the dog off also where only its body would be in front of it', () => {
    // Tarry ends 100 above the edge: less than the dog is high.
    const low = { id: 1, x: 0, y: 100, width: 400, height: 200, own: true };
    const edge = { id: 2, x: 0, y: 400, width: 1000, height: 300 };
    expect(findPerches([edge, low], screen, 170)).toEqual([{ windowId: 2, left: 400, right: 1000, y: 400 }]);
    // And leaves it alone when Tarry is well clear above.
    expect(findPerches([edge, { ...low, height: 100 }], screen, 170)).toEqual([{ windowId: 2, left: 0, right: 1000, y: 400 }]);
  });
});
