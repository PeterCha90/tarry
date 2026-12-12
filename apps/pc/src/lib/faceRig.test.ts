import { DOG_PRESET_META } from '@tarry/shared';
import { describe, expect, it } from 'vitest';
import { FACE_MAX_SHIFT, FACE_RIGS, bakeFaceDepth, faceDepth, headDirection, movedPoint, stepSpring } from './faceRig';

const presets = DOG_PRESET_META.map((m) => ({ id: m.id, eyes: m.eyes, rig: FACE_RIGS[m.id]! }));

describe('faceDepth', () => {
  it('every preset with eyes has a face to turn', () => {
    for (const m of DOG_PRESET_META) if (m.eyes) expect(FACE_RIGS[m.id], m.id).toBeDefined();
  });

  it('nose, mouth and chin move the full distance together', () => {
    for (const { id, rig } of presets) {
      const [mx, top, bottom, half] = rig.muzzle;
      for (const [x, y] of [[mx, top], [mx, (top + bottom) / 2], [mx, bottom], [mx - half, bottom], [mx + half, top]] as const) {
        expect(faceDepth(x, y, rig), `${id} at ${x},${y}`).toBeCloseTo(1, 5);
      }
    }
  });

  it('the eyes move clearly less than the muzzle, and still a good part of the way', () => {
    for (const { id, eyes, rig } of presets) {
      for (const eye of eyes ?? []) {
        const d = faceDepth(eye.cx, eye.cy, rig);
        expect(d, id).toBeGreaterThan(0.4);
        expect(d, id).toBeLessThan(0.8);
      }
    }
  });

  it('the edge of the picture and the body under the chin stay put', () => {
    for (const { id, rig } of presets) {
      for (const [x, y] of [[0.02, 0.02], [0.98, 0.5], [0.5, 0.98], [0.5, 0.02], [0.5, rig.muzzle[2] + 0.14]] as const) {
        expect(Math.abs(faceDepth(x, y, rig)), `${id} at ${x},${y}`).toBeLessThan(0.02);
      }
    }
  });

  it('upright ears swing against the turn, hanging ears barely move', () => {
    for (const { id, rig } of presets) {
      const [ex, ey] = rig.ears[0];
      const d = faceDepth(ex, ey - rig.ears[0][3] * 0.4, rig);
      if (rig.earsUp) expect(d, id).toBeLessThan(-0.1);
      else expect(Math.abs(d), id).toBeLessThan(0.3);
    }
  });

  it('never folds the picture over itself: neighbours keep their order at a full turn', () => {
    const n = 200;
    for (const { id, rig } of presets) {
      let steepest = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const x = (i + 0.5) / n;
          const y = (j + 0.5) / n;
          const d = faceDepth(x, y, rig);
          steepest = Math.max(steepest, Math.abs(faceDepth(x + 1 / n, y, rig) - d) * n, Math.abs(faceDepth(x, y + 1 / n, rig) - d) * n);
        }
      }
      expect(steepest * FACE_MAX_SHIFT, id).toBeLessThan(0.7);
    }
  });
});

describe('bakeFaceDepth', () => {
  it('stores each depth as a byte the shader can read back, zero exactly', () => {
    const rig = FACE_RIGS['dog-01']!;
    const side = 64;
    const bytes = bakeFaceDepth(rig, side);
    expect(bytes).toHaveLength(side * side);
    expect(bytes[0]).toBe(128);
    const at = (x: number, y: number) => (bytes[Math.floor(y * side) * side + Math.floor(x * side)]! - 128) / 127;
    expect(at(rig.muzzle[0], (rig.muzzle[1] + rig.muzzle[2]) / 2)).toBeCloseTo(1, 2);
    expect(at(rig.ears[0][0], rig.ears[0][1] - 0.04)).toBeLessThan(-0.1);
  });
});

describe('movedPoint', () => {
  const rig = FACE_RIGS['dog-01']!;
  it('the muzzle travels the whole shift, the corner of the picture none', () => {
    const p = movedPoint(rig.muzzle[0], rig.muzzle[1] + 0.05, 0.04, 0, rig);
    expect(p.x - rig.muzzle[0]).toBeCloseTo(0.04, 4);
    expect(movedPoint(0.02, 0.02, 0.04, 0.03, rig)).toEqual({ x: 0.02, y: 0.02 });
  });
  it('lands where the drawing puts that point: looking back from there finds the start', () => {
    const [x, y] = [0.3852, 0.4235];
    const q = movedPoint(x, y, 0.04, -0.03, rig);
    const d = faceDepth(q.x, q.y, rig);
    expect(q.x - 0.04 * d).toBeCloseTo(x, 3);
    expect(q.y + 0.03 * d).toBeCloseTo(y, 3);
  });
});

describe('headDirection', () => {
  const c = { x: 100, y: 100 };
  it('looks straight ahead with no pointer', () => {
    expect(headDirection(c, null)).toEqual({ x: 0, y: 0 });
  });
  it('barely turns for a pointer beside the face and never passes a full turn', () => {
    expect(Math.hypot(headDirection(c, { x: 130, y: 100 }).x)).toBeLessThan(0.15);
    const far = headDirection(c, { x: 5000, y: -3000 });
    expect(Math.hypot(far.x, far.y)).toBeLessThanOrEqual(1);
    expect(Math.hypot(far.x, far.y)).toBeGreaterThan(0.95);
    expect(far.x).toBeGreaterThan(0);
    expect(far.y).toBeLessThan(0);
  });
});

describe('stepSpring', () => {
  it('arrives, with only a faint overshoot, the same at any frame rate', () => {
    const run = (dt: number) => {
      const s = { x: 0, v: 0 };
      let peak = 0;
      let rested = -1;
      for (let t = 0; t < 2000; t += dt) {
        if (stepSpring(s, 1, dt) && rested < 0) rested = t;
        peak = Math.max(peak, s.x);
      }
      return { s, peak, rested };
    };
    const fast = run(8);
    const slow = run(32);
    for (const r of [fast, slow]) {
      expect(r.s.x).toBe(1);
      expect(r.peak).toBeGreaterThan(1);
      expect(r.peak).toBeLessThan(1.06);
      expect(r.rested).toBeGreaterThan(300);
      expect(r.rested).toBeLessThan(1200);
    }
    expect(fast.peak).toBeCloseTo(slow.peak, 2);
  });
  it('is behind the target after 100 ms: the eyes get there first', () => {
    const s = { x: 0, v: 0 };
    stepSpring(s, 1, 100);
    expect(s.x).toBeLessThan(0.4);
  });
});
