import { describe, expect, it } from 'vitest';
import { CROUCH_SECONDS, freeEnds, heightOver, moveHand, placeOf, press, release, seeWindows, show, startLife, heldUp, played, stepLife, type Dog, type Life, type World } from './life';
import { HOP } from './carry';
import { TIMES } from './mind';
import type { Rect } from './perch';

const half = () => 0.5;
const DT = 1 / 60;
const dog: Dog = { width: 170, pace: 85, grip: { high: 105, low: 65 } };
const finder: Rect = { id: 7, x: 300, y: 400, width: 600, height: 300 };
const world = (...windows: Rect[]): World => ({ area: { x: 0, y: 25, width: 1400, height: 850 }, floorY: 860, windows });
const floor = world();

function run(s: Life, seconds: number, w: World, each?: (s: Life) => void): Life {
  for (let t = 0; t < seconds; t += DT) {
    s = stepLife(s, DT, w, dog, half);
    each?.(s);
  }
  return s;
}
/** Takes the dog at its back and lets it go with its feet at a place. */
function put(s: Life, x: number, feetY: number, w: World): Life {
  s = press(s, { x: s.at.x, y: s.at.y - 70 });
  s = run(moveHand(s, { x, y: feetY - dog.grip.high }), 0.5, w);
  return release(s, true, w, dog.width, half);
}
const start = (w: World) => startLife(null, w, dog.width, half);
const onFinder = (w = world(finder)) => run(put(start(w), 600, 405, w), 0.2, w);

describe('in the hand', () => {
  it('hangs with its scruff under the pointer, and its feet are not on the floor', () => {
    let s = press(start(floor), { x: 720, y: 800 });
    s = run(moveHand(s, { x: 500, y: 300 }), 0.5, floor);
    expect(show(s).action).toBe('held');
    expect(s.at.x).toBeCloseTo(500);
    expect(s.at.y - s.handHeight).toBeCloseTo(300);
    expect(s.handHeight).toBe(dog.grip.high);
  });

  it('goes into the hand without a jump', () => {
    let s = press(start(floor), { x: 740, y: 810 });
    s = moveHand(s, { x: 746, y: 805 });
    let { x, y } = s.at;
    s = run(s, 0.5, floor, (now) => {
      expect(Math.hypot(now.at.x - x, now.at.y - y)).toBeLessThan(12);
      ({ x, y } = now.at);
    });
    expect(s.at.x).toBeCloseTo(746);
  });

  it('takes a click for a click', () => {
    const s = release(press(start(floor), { x: 700, y: 800 }), true, floor, dog.width, half);
    expect(s.mind.mood).toBe('happy');
    expect(s.flight).toBeNull();
  });
});

describe('let go', () => {
  it('stands on an edge that is close, without falling', () => {
    for (const feetY of [380, 400, 420]) {
      const s = put(start(world(finder)), 600, feetY, world(finder));
      expect(s.flight).toBeNull();
      expect(s.perch?.windowId).toBe(7);
      expect(s.at.y).toBe(400);
      // Drawn where it was, and there in a moment.
      expect(s.at.y + s.lag.y).toBeCloseTo(feetY, 0);
      expect(Math.abs(run(s, 0.3, world(finder)).lag.y)).toBeLessThan(0.1);
    }
  });

  it('falls to the edge below, or to the floor', () => {
    const w = world(finder);
    const above = put(start(w), 600, 200, w);
    expect(show(above).action).toBe('fall');
    expect(run(above, 1, w)).toMatchObject({ perch: { windowId: 7 }, at: { x: 600, y: 400 }, mind: { mood: 'resting' } });
    expect(run(put(start(w), 1100, 200, w), 1, w)).toMatchObject({ perch: null, at: { x: 1100, y: 860 } });
    expect(run(put(start(floor), 600, 200, floor), 1, floor)).toMatchObject({ perch: null, at: { y: 860 } });
  });
});

describe('heightOver', () => {
  it('is the way down to the next edge or the floor, and nothing where it stands', () => {
    const w = world(finder);
    expect(heightOver(start(w), w, dog.width)).toBe(0);
    expect(heightOver(onFinder(), w, dog.width)).toBe(0);
    const air = { ...start(w), at: { x: 600, y: 350 } };
    expect(heightOver(air, w, dog.width)).toBe(50);
    expect(heightOver({ ...air, at: { x: 1200, y: 350 } }, w, dog.width)).toBe(510);
  });
});

describe('on a window', () => {
  it('walks between its ends, and turns there', () => {
    let s = onFinder();
    const xs: number[] = [];
    const dirs = new Set<number>();
    const w = world(finder);
    // It must not want to jump, beg or rest here.
    for (let i = 0; i < 40; i++) {
      s = { ...s, mind: { ...s.mind, mood: 'walking', left: 99, ignored: 0, hopIn: 99 } };
      s = run(s, 1, w, (now) => {
        xs.push(now.at.x);
        dirs.add(now.walker.dir);
        expect(now.at.y).toBe(400);
      });
    }
    // Near the ends, and never with a paw beyond them.
    for (const gap of [Math.min(...xs) - (300 + 85), 900 - 85 - Math.max(...xs)]) {
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(20);
    }
    expect([...dirs].sort((a, b) => a - b)).toEqual([-1, 1]);
    for (let i = 1; i < xs.length; i++) expect(Math.abs(xs[i]! - xs[i - 1]!)).toBeLessThan(2);
  });

  it('rests, begs and sulks there as on the floor', () => {
    const blocked = world({ ...finder, x: 0, width: 1400 });
    const s = run(onFinder(blocked), TIMES.begAfter + TIMES.beg + 10, blocked);
    expect(s).toMatchObject({ mind: { mood: 'sulking' }, perch: { windowId: 7 } });
  });

  it('goes along with the window', () => {
    let s = onFinder();
    let windows = [finder];
    const { x } = s.at;
    for (let i = 1; i <= 20; i++) {
      const next = [{ ...finder, x: 300 + 30 * i, y: 400 - 10 * i }];
      s = seeWindows(s, windows, world(...next), dog.width);
      windows = next;
      const drawn = s.at.x + s.lag.x;
      s = run(s, DT * 1.5, world(...next));
      // Smoothly, and not behind for long.
      expect(s.at.x + s.lag.x - drawn).toBeLessThan(40);
    }
    expect(s.perch).toMatchObject({ windowId: 7, y: 200 });
    expect(s.at.y).toBe(200);
    expect(s.at.x).toBeCloseTo(x + 600, -1);
    expect(s.beat).toBeNull();
  });

  it('is not carried when only the far end is pulled, and pushed when its own end comes', () => {
    const s = onFinder();
    const wider = [{ ...finder, x: 200, width: 700 }];
    expect(seeWindows(s, [finder], world(...wider), dog.width).at.x).toBe(s.at.x);
    const narrow = [{ ...finder, width: 345 }];
    const pushed = seeWindows(s, [finder], world(...narrow), dog.width);
    expect(run(pushed, 1, world(...narrow)).at.x).toBeLessThanOrEqual(645 - 85);
  });

  it('starts and then falls when the window is closed or covered', () => {
    for (const windows of [[], [{ id: 9, x: 200, y: 300, width: 900, height: 300 }, finder]]) {
      const w = world(...windows);
      let s = seeWindows(onFinder(), [finder], w, dog.width);
      expect(show(s).action).toBe('startle');
      // Looking again does not start it again.
      s = seeWindows(run(s, 0.2, w), windows, w, dog.width);
      s = run(s, 0.15, w);
      expect(show(s).action).toBe('fall');
      expect(run(s, 1.5, w)).toMatchObject({ perch: null, at: { y: 860 }, flight: null });
    }
  });
});

describe('jumping down', () => {
  it('walks to an end, gathers, and goes over it in an arc', () => {
    const w = world(finder);
    let s = onFinder();
    s = { ...s, mind: { ...s.mind, mood: 'walking', hopIn: 0, left: 99 } };
    const seen: string[] = [];
    const path: Life[] = [];
    s = run(s, 25, w, (now) => {
      const { action } = show(now);
      if (seen.at(-1) !== action) seen.push(action);
      if (now.flight) path.push(now);
    });
    const at = seen.indexOf('crouch');
    expect(seen.slice(at, at + 2)).toEqual(['crouch', 'fall']);
    expect(CROUCH_SECONDS).toBeGreaterThan(0.2);
    expect(Math.min(...path.map(({ at: { y } }) => y))).toBeLessThan(400 - 15);
    const [first, last] = [path[0]!.at.x, path.at(-1)!.at.x];
    expect(Math.abs(last - first)).toBeGreaterThan(85);
    expect(last < 300 || last > 900).toBe(true);
    for (let i = 1; i < path.length; i++) expect(Math.abs(path[i]!.at.x - path[i - 1]!.at.x)).toBeLessThan(HOP.forward * DT + 0.1);
    expect(s).toMatchObject({ perch: null, at: { y: 860 } });
    expect(s.mind.mood).not.toBe('leaving');
  });

  it('lands on the next window below', () => {
    const low: Rect = { id: 8, x: 0, y: 600, width: 1400, height: 200 };
    const w = world(finder, low);
    let s = run(put(start(w), 600, 405, w), 0.2, w);
    s = { ...s, mind: { ...s.mind, mood: 'walking', hopIn: 0, left: 99 } };
    let down: Life | undefined;
    run(s, 25, w, (now) => {
      if (!down && now.perch?.windowId === 8) down = now;
    });
    expect(down?.at.y).toBe(600);
  });

  it('does not stand where its head would be over the menu bar', () => {
    const high = world({ ...finder, y: 60 });
    expect(run(put(start(high), 600, 60, high), 1.5, high).perch).toBeNull();
  });

  it('only goes where there is room beside the window', () => {
    expect(freeEnds(onFinder(), world(finder), dog.width)).toEqual([-1, 1]);
    const wide = world({ ...finder, x: 20, width: 800 });
    expect(freeEnds(onFinder(wide), wide, dog.width)).toEqual([1]);
    const full = world({ ...finder, x: 0, width: 1400 });
    expect(freeEnds(onFinder(full), full, dog.width)).toEqual([]);
  });
});

describe('after a restart', () => {
  const place = placeOf(onFinder(), world(finder), dog.width);

  it('is on the window it was put on, if that is there, and else on the floor below', () => {
    expect(startLife(place, world(finder), dog.width, half)).toMatchObject({ perch: { windowId: 7 }, at: { y: 400 } });
    const s = startLife(place, floor, dog.width, half);
    expect(s).toMatchObject({ perch: null, at: { y: 860 } });
    expect(s.at.x).toBeCloseTo(600, 0);
  });
});

describe('after playing', () => {
  it('stands and rests where the play left it, on the same ground', () => {
    const w = world(finder);
    const s = played(onFinder(w), 700, half);
    expect(s.at).toEqual({ x: 700, y: 400 });
    expect(s.perch?.windowId).toBe(7);
    expect(s.mind).toMatchObject({ mood: 'resting', ignored: 0 });
    const later = run(s, 1, w);
    expect(later.at.x).toBeCloseTo(700);
    // As in any rest: toward the owner, a little turned so that its body shows.
    expect(show(later).heading).toBeCloseTo(0.3);
  });

  it('a walk that was held up sets off from a stand', () => {
    const walking = run(start(floor), 1, floor);
    expect(walking.walker.phase).toBe('walking');
    expect(heldUp(walking).walker).toMatchObject({ phase: 'starting', speed: 0 });
    const resting = played(walking, walking.at.x, half);
    expect(heldUp(resting).walker.phase).toBe('looking');
  });
});
