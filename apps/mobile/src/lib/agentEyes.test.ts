import { DOG_PRESET_META } from '@tarry/shared';
import { createGazeSource, gazeShiftPx, idleGlance, nextBlinkDelay, pupilFrame, swayDegrees } from './agentEyes';

describe('pupilFrame', () => {
  it('centres the pupil on the eye in px', () => {
    const f = pupilFrame({ cx: 0.4, cy: 0.3, r: 0.02 }, 100);
    expect(f.diameter).toBeCloseTo(4);
    expect(f.left + f.diameter / 2).toBeCloseTo(40);
    expect(f.top + f.diameter / 2).toBeCloseTo(30);
  });
  it('stays inside the picture for every preset', () => {
    for (const d of DOG_PRESET_META) {
      for (const e of d.eyes ?? []) {
        const f = pupilFrame(e, 64);
        expect(f.left).toBeGreaterThan(0);
        expect(f.left + f.diameter).toBeLessThan(64);
        expect(f.top).toBeGreaterThan(0);
      }
    }
  });
});

describe('gazeShiftPx', () => {
  it('is zero without a target', () => expect(gazeShiftPx({ x: 0, y: 0 }, null, 4)).toEqual({ x: 0, y: 0 }));
  it('moves toward a far target by at most 0.45 eye radii', () => {
    const s = gazeShiftPx({ x: 0, y: 0 }, { x: 0, y: 900 }, 10);
    expect(s.x).toBeCloseTo(0);
    expect(s.y).toBeCloseTo(4.5);
  });
});

describe('idleGlance', () => {
  it('stays within bounds', () => {
    expect(idleGlance(0.5, 0.5)).toEqual({ x: 0, y: 0 });
    const a = idleGlance(1, 0);
    expect(a.x).toBeCloseTo(0.35);
    expect(a.y).toBeCloseTo(-0.21);
    expect(idleGlance(9, -9).x).toBeCloseTo(0.35);
  });
});

describe('timing helpers', () => {
  it('blink delay is randomised within bounds', () => {
    expect(nextBlinkDelay(0)).toBe(2600);
    expect(nextBlinkDelay(1)).toBe(6200);
  });
  it('sway is a bounded sine', () => {
    expect(swayDegrees(0)).toBeCloseTo(0);
    expect(swayDegrees(0.25)).toBeCloseTo(2.5);
    expect(swayDegrees(0.75)).toBeCloseTo(-2.5);
  });
});

describe('createGazeSource', () => {
  it('remembers the last touch and notifies subscribers until unsubscribed', () => {
    const g = createGazeSource();
    const seen: number[] = [];
    const off = g.subscribe((p) => seen.push(p.x));
    expect(g.get()).toBeNull();
    g.set({ x: 3, y: 4 });
    off();
    g.set({ x: 5, y: 6 });
    expect(seen).toEqual([3]);
    expect(g.get()).toEqual({ x: 5, y: 6 });
  });
});
