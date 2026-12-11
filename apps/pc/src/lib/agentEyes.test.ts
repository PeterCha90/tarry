import { describe, expect, it } from 'vitest';
import { DOG_PRESET_META } from '@tarry/shared';
import { blinkScale, easeToward, nextBlinkDelay, pupilBox, pupilShiftPx, tiltToward, FACE_MAX_SHIFT, faceGeometry, faceWeight, lookDirection } from './agentEyes';

describe('pupilBox', () => {
  it('centres a pupil on the eye fractions', () => {
    const b = pupilBox({ cx: 0.4, cy: 0.3, r: 0.02 });
    expect(b.width).toBeCloseTo(4);
    expect(b.left + b.width / 2).toBeCloseTo(40);
    expect(b.top + b.width / 2).toBeCloseTo(30);
  });
  it('keeps the vertical centre for non-square boxes', () => {
    const b = pupilBox({ cx: 0.5, cy: 0.5, r: 0.05 }, 2);
    expect(b.top).toBeCloseTo(40);
  });
  it('stays inside the picture for every preset', () => {
    for (const d of DOG_PRESET_META) {
      for (const e of d.eyes ?? []) {
        const b = pupilBox(e);
        expect(b.left).toBeGreaterThan(0);
        expect(b.left + b.width).toBeLessThan(100);
        expect(b.top).toBeGreaterThan(0);
      }
    }
  });
});

describe('pupilShiftPx', () => {
  const eye = { x: 100, y: 100 };
  it('is zero without a pointer', () => expect(pupilShiftPx(eye, null, 5)).toEqual({ x: 0, y: 0 }));
  it('moves toward the pointer, scaled by the eye radius, never past maxShift', () => {
    const s = pupilShiftPx(eye, { x: 1100, y: 100 }, 10);
    expect(s.x).toBeCloseTo(4.5);
    expect(s.y).toBeCloseTo(0);
    const d = pupilShiftPx(eye, { x: 1100, y: 1100 }, 10);
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(4.5);
    expect(d.x).toBeGreaterThan(0);
    expect(d.y).toBeGreaterThan(0);
  });
  it('moves less for nearby pointers', () => {
    expect(Math.abs(pupilShiftPx(eye, { x: 140, y: 100 }, 10).x)).toBeLessThan(4.5);
  });
});

describe('easeToward', () => {
  it('approaches the target monotonically and snaps when close', () => {
    let v = 0;
    let prev = 0;
    for (let i = 0; i < 200; i++) {
      v = easeToward(v, 10, 16);
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeLessThanOrEqual(10);
      prev = v;
    }
    expect(v).toBe(10);
  });
  it('snaps with tau 0 and is frame-rate independent', () => {
    expect(easeToward(0, 5, 16, 0)).toBe(5);
    expect(easeToward(easeToward(0, 10, 8), 10, 8)).toBeCloseTo(easeToward(0, 10, 16), 5);
  });
});

describe('blink', () => {
  it('is open outside the blink and closed at the midpoint', () => {
    expect(blinkScale(-5)).toBe(1);
    expect(blinkScale(0)).toBe(1);
    expect(blinkScale(60)).toBeCloseTo(0.1);
    expect(blinkScale(120)).toBe(1);
    expect(blinkScale(30)).toBeGreaterThan(0.1);
  });
  it('randomised delay stays within bounds', () => {
    expect(nextBlinkDelay(0)).toBe(2600);
    expect(nextBlinkDelay(1)).toBe(6200);
    expect(nextBlinkDelay(0.5)).toBeCloseTo(4400);
  });
});

describe('tiltToward', () => {
  it('is flat without a pointer and bounded', () => {
    expect(tiltToward({ x: 0, y: 0 }, null)).toEqual({ rotX: 0, rotY: 0, tx: 0, ty: 0 });
    const t = tiltToward({ x: 0, y: 0 }, { x: 5000, y: -5000 });
    expect(t.rotY).toBeCloseTo(7);
    expect(t.rotX).toBeCloseTo(7);
    expect(t.tx).toBeCloseTo(4);
    expect(t.ty).toBeCloseTo(-4);
  });
});

describe('turning the face', () => {
  const eyes = DOG_PRESET_META[0]!.eyes!;
  const g = faceGeometry(eyes);

  it('pushes the middle of the face and leaves the ears, the body and the background alone', () => {
    expect(faceWeight(g.cx, g.cy, g)).toBeCloseTo(1, 5);
    // both eyes ride along, by the same amount
    const [l, r] = eyes;
    expect(faceWeight(l.cx, l.cy, g)).toBeGreaterThan(0.5);
    expect(faceWeight(l.cx, l.cy, g)).toBeCloseTo(faceWeight(r.cx, r.cy, g), 1);
    // corners, the top edge (ears), the scarf and chest under the chin
    for (const [x, y] of [[0.02, 0.02], [0.98, 0.02], [0.5, 0.03], [0.5, 0.72], [0.5, 0.95], [0.05, 0.5], [0.95, 0.5]] as const) {
      expect(faceWeight(x, y, g)).toBe(0);
    }
  });

  it('fades out smoothly: no step anywhere a seam could show', () => {
    let worst = 0;
    for (let y = 0; y <= 1; y += 0.01) {
      for (let x = 0; x < 1; x += 0.01) worst = Math.max(worst, Math.abs(faceWeight(x + 0.01, y, g) - faceWeight(x, y, g)), Math.abs(faceWeight(x, y + 0.01, g) - faceWeight(x, y, g)));
    }
    // neighbouring points 1% of the picture apart never differ by more than a tenth of the full push
    expect(worst).toBeLessThan(0.1);
    // and the push never folds the picture over itself: it changes more slowly than the position does
    expect(worst * FACE_MAX_SHIFT).toBeLessThan(0.01);
  });

  it('every preset keeps its face inside the picture', () => {
    for (const meta of DOG_PRESET_META) {
      if (!meta.eyes) continue;
      const f = faceGeometry(meta.eyes);
      expect(f.cx - f.r).toBeGreaterThan(0);
      expect(f.cx + f.r).toBeLessThan(1);
      expect(f.cy - f.r).toBeGreaterThan(0);
      expect(f.neck).toBeLessThan(0.75);
    }
  });

  it('looks straight ahead without a pointer and never turns further than a full turn', () => {
    const c = { x: 100, y: 100 };
    expect(lookDirection(c, null)).toEqual({ x: 0, y: 0 });
    expect(lookDirection(c, { x: 260, y: 100 })).toEqual({ x: 0.5, y: 0 });
    const far = lookDirection(c, { x: 5000, y: 5000 });
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(1, 5);
    expect(far.x).toBeCloseTo(far.y, 5);
  });
});

