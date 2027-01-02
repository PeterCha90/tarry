import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { dogView } from './dogView';
import {
  cameraFor,
  canvasShift,
  flickOf,
  floorRange,
  MENU,
  menuFrame,
  pixelRatioFor,
  SIDE,
  smallView,
  STAGE_HEIGHT,
  stageFrame,
  stageViewFor,
  takesPointer,
  throwBounds,
  throwOf,
  WEAK_FLICK,
  type CanvasView,
  type Frame,
} from './stage';

const SIZE = 170;
const area: Frame = { x: 0, y: 25, width: 1440, height: 875 };
const smallAt = (dogX: number, bottom = 900): Frame => ({ x: dogX - SIZE / 2, y: bottom - SIZE, width: SIZE, height: SIZE });
const floor = floorRange(null, area, SIZE);
const holds = (outer: Frame, inner: Frame) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

describe('the menu', () => {
  it('goes to the right of the dog, and to the left where the screen ends', () => {
    const middle = menuFrame(smallAt(700), area);
    expect(middle.side).toBe('right');
    expect(middle.frame.x).toBe(smallAt(700).x);
    const end = menuFrame(smallAt(1440 - SIZE / 2), area);
    expect(end.side).toBe('left');
    expect(end.frame.x + end.frame.width).toBe(1440);
    // Four items are higher than the dog's window: it grows upward, on the same lower edge.
    for (const m of [middle, end]) {
      expect(m.up).toBe(MENU.up);
      expect(m.frame.height).toBe(MENU.up + MENU.height);
      expect(m.frame.y + m.frame.height).toBe(900);
    }
  });

  it('has room for four items', () => {
    expect(MENU).toEqual({ width: 168, height: 156, gap: 6, up: 36 });
  });

  it('comes down beside a dog near the top of the screen', () => {
    const high = menuFrame(smallAt(700, area.y + 170), area);
    expect(high.up).toBe(170 - MENU.height);
    expect(high.frame.y).toBe(area.y);
  });
});

describe('the stage', () => {
  it('is wide around the dog in the middle of the screen, on the same lower edge', () => {
    const stage = stageFrame(smallAt(720), area, floor);
    expect(stage).toEqual({ x: 720 - SIDE.most, y: 900 - STAGE_HEIGHT, width: 2 * SIDE.most, height: STAGE_HEIGHT });
  });

  it('stops at the ends of the screen and still holds the dog', () => {
    for (const dogX of [floor.min, floor.max]) {
      const small = smallAt(dogX);
      const stage = stageFrame(small, area, floor);
      expect(stage.x).toBeGreaterThanOrEqual(0);
      expect(stage.x + stage.width).toBeLessThanOrEqual(1440);
      expect(stage.y + stage.height).toBe(900);
      expect(holds(stage, small)).toBe(true);
    }
  });

  it('on a narrow window is still wide enough to toss from beside the dog', () => {
    const perch = { windowId: 1, left: 500, right: 840, y: 400 };
    const stage = stageFrame(smallAt(670, 416), area, floorRange(perch, area, SIZE));
    expect(stage.width).toBe(2 * SIDE.least);
    // Under the top of the screen there is not room for all of the height.
    expect(stage).toMatchObject({ y: 25, height: 391 });
  });

  it('is never lower than the dog’s own window', () => {
    const stage = stageFrame(smallAt(700, 160), area, floor);
    expect(stage.height).toBe(SIZE);
  });
});

describe('the canvas stays put on the screen while the window changes', () => {
  it('both ways', () => {
    const small = smallAt(1300);
    const grown = stageFrame(small, area, floor);
    // The stage canvas starts where the stage does.
    const stage = canvasShift(grown.x, small, grown);
    expect(small.x + stage.smallLeft).toBe(grown.x);
    expect(grown.x + stage.wideLeft).toBe(grown.x);
    // The small canvas in the menu's window stays where the small window was.
    const menu = menuFrame(smallAt(1440 - SIZE / 2), area).frame;
    const dog = canvasShift(1440 - SIZE, smallAt(1440 - SIZE / 2), menu);
    expect(dog.smallLeft).toBe(0);
    expect(menu.x + dog.wideLeft).toBe(1440 - SIZE);
  });
});

/** Where a point of the dog's world is on the screen, seen through a canvas whose top left is at `origin`. */
function screenOf(canvas: CanvasView, origin: { x: number; y: number }, point: [number, number, number]) {
  const c = cameraFor(dogView(SIZE, 1.7), SIZE, canvas);
  const camera = new PerspectiveCamera(c.fov, c.aspect, c.near, c.far);
  camera.position.set(c.position.x, c.position.y, c.position.z);
  camera.lookAt(c.target.x, c.target.y, c.target.z);
  camera.setViewOffset(c.full.width, c.full.height, c.offset.x, c.offset.y, canvas.width, canvas.height);
  camera.updateMatrixWorld();
  const p = new Vector3(...point).project(camera);
  return { x: origin.x + ((p.x + 1) / 2) * canvas.width, y: origin.y + ((1 - p.y) / 2) * canvas.height };
}

describe('the camera of the stage', () => {
  it('sees the dog exactly where the small window had it, also near an end of the screen', () => {
    for (const dogX of [floor.min, 700, floor.max]) {
      const small = smallAt(dogX);
      const stage = stageFrame(small, area, floor);
      for (const point of [[0, 0, 0], [0.4, 1.2, 0.6], [-0.7, 0.2, -0.4]] as [number, number, number][]) {
        const before = screenOf(smallView(SIZE), small, point);
        const after = screenOf(stageViewFor(stage, small), stage, point);
        expect(after.x).toBeCloseTo(before.x, 6);
        expect(after.y).toBeCloseTo(before.y, 6);
      }
    }
  });

  it('further back keeps the size, and the middle of the dog where it was', () => {
    const small = smallAt(700);
    const stage = stageFrame(small, area, floor);
    const middle = dogView(SIZE, 1.7).middle;
    const near = screenOf(stageViewFor(stage, small, 1), stage, [0.5, middle, 0]);
    const far = screenOf(stageViewFor(stage, small, 4), stage, [0.5, middle, 0]);
    expect(far.x).toBeCloseTo(near.x, 6);
    expect(far.y).toBeCloseTo(near.y, 6);
  });

  it('draws fewer pixels a point only on a very wide stage', () => {
    expect(pixelRatioFor(170, 170)).toBe(2);
    expect(pixelRatioFor(1240, 420)).toBe(2);
    expect(pixelRatioFor(2400, 420)).toBeCloseTo(Math.sqrt(2_400_000 / (2400 * 420)), 6);
  });
});

describe('the throw', () => {
  const stage = stageFrame(smallAt(700), area, floor);

  it('lands between the ends of the floor', () => {
    const perch = { windowId: 1, left: 500, right: 900, y: 500 };
    const b = throwBounds(floorRange(perch, area, SIZE), stage, 700, 90, 0.8);
    expect(b.minX * 90 + 700).toBeCloseTo(585);
    expect(b.maxX * 90 + 700).toBeCloseTo(815);
    expect(b.maxZ).toBe(0.8);
  });

  it('stays inside the stage on a long floor, and on the screen at its ends', () => {
    const b = throwBounds(floor, stage, 700, 90, 0.8);
    expect(b.minX * 90 + 700).toBeGreaterThanOrEqual(stage.x);
    expect(b.maxX * 90 + 700).toBeLessThanOrEqual(stage.x + stage.width);
    const end = throwBounds(floor, stageFrame(smallAt(floor.min), area, floor), floor.min, 90, 0.8);
    expect(end.minX).toBeCloseTo(0);
    expect(end.maxX).toBeGreaterThan(3);
  });

  it('takes the speed of the last movement', () => {
    const samples = [0, 16, 32, 48, 64].map((t) => ({ x: t * 2, y: 100 - t, t }));
    expect(flickOf(samples, 70)).toEqual({ x: 2000, y: -1000 });
    // Held still before letting go.
    expect(flickOf(samples, 400)).toEqual({ x: 0, y: 0 });
    expect(flickOf([], 0)).toEqual({ x: 0, y: 0 });
  });

  it('does not throw on a weak flick', () => {
    expect(throwOf({ x: WEAK_FLICK - 1, y: 0 }, 90, { left: 1, right: 1 })).toBeNull();
  });

  it('goes mainly sideways, the way of the flick, with an arc and a little depth', () => {
    for (const [x, y] of [[1400, -600], [-1400, -600], [900, 300]] as const) {
      const v = throwOf({ x, y }, 90, { left: 400, right: 400 })!;
      expect(Math.sign(v.x)).toBe(Math.sign(x));
      expect(v.y).toBeGreaterThan(1);
      expect(v.z).toBeLessThan(0);
      expect(Math.abs(v.z)).toBeLessThan(0.2 * Math.abs(v.x));
    }
  });

  it('straight up goes to the side with more room', () => {
    expect(throwOf({ x: 0, y: -1500 }, 90, { left: 900, right: 100 })!.x).toBeLessThan(0);
    expect(throwOf({ x: 0, y: -1500 }, 90, { left: 100, right: 900 })!.x).toBeGreaterThan(0);
  });
});

describe('the pointer', () => {
  const menu = { x: 176, y: 54, width: 132, height: 80 };
  const prop = { x: 85, y: 150, radius: 30 };

  it('is taken over the menu, the prop and the dog, and let through elsewhere', () => {
    const nowhere = () => false;
    expect(takesPointer({ x: 200, y: 80 }, { menu, prop, dog: nowhere })).toBe(true);
    expect(takesPointer({ x: 100, y: 160 }, { menu, prop, dog: nowhere })).toBe(true);
    expect(takesPointer({ x: 60, y: 60 }, { menu, prop, dog: () => true })).toBe(true);
    expect(takesPointer({ x: 60, y: 60 }, { menu, prop, dog: nowhere })).toBe(false);
    expect(takesPointer({ x: 200, y: 80 }, { menu: null, prop: null, dog: nowhere })).toBe(false);
  });
});
