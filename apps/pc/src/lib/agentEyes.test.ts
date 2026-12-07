import { describe, expect, it } from 'vitest';
import { DOG_PRESET_META } from '@tarry/shared';
import { blinkScale, easeToward, headerLift, nextBlinkDelay, pupilBox, pupilShiftPx, tiltToward } from './agentEyes';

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

describe('headerLift', () => {
  const agent = { left: 462, top: 120, width: 76, height: 76 };
  const head = { left: 260, top: 40, width: 480, height: 68 };
  it('moves the compact avatar to the header centre', () => {
    // compact 48px: centre at 120 + 24 -> header centre 74
    expect(headerLift(agent, 48, head, [{ left: 288, top: 52, width: 150, height: 40 }])).toBe(-70);
  });
  it('stays put when the title reaches the middle', () => {
    expect(headerLift(agent, 48, head, [{ left: 288, top: 52, width: 230, height: 40 }])).toBe(0);
  });
  it('ignores empty boxes', () => {
    expect(headerLift(agent, 48, head, [{ left: 480, top: 52, width: 0, height: 0 }])).toBe(-70);
  });
});
