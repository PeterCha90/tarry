import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { LEGS, type LegName } from './bones.js';
import { Feet, type Body } from './feet.js';
import { cadence, DUTY, gaitFor, legPhase, swingLift, swingTravel } from './gait.js';
import { middleJoint } from './ik.js';

const gait = gaitFor(0.92);
const { stride: STRIDE, cycle: CYCLE_SECONDS, speed: WALK_SPEED } = gait;

describe('the walk', () => {
  it('has four beats, a quarter of a cycle apart, hind foot before the front foot of the same side', () => {
    const landings = LEGS.map((leg) => [leg, [0, 0.25, 0.5, 0.75].find((phase) => legPhase(leg, phase) < 1e-9)]);
    expect(Object.fromEntries(landings)).toEqual({ hindLeft: 0, frontLeft: 0.25, hindRight: 0.5, frontRight: 0.75 });
  });

  it('always has two or three feet on the ground', () => {
    for (let i = 0; i < 200; i++) {
      const down = LEGS.filter((leg) => legPhase(leg, i / 200 + 0.001) < DUTY).length;
      expect([2, 3]).toContain(down);
    }
  });

  it('covers one stride per cycle at full speed, and shorter ones when it is slower', () => {
    expect(WALK_SPEED / cadence(gait, WALK_SPEED)).toBeCloseTo(STRIDE);
    expect(1 / cadence(gait, WALK_SPEED)).toBeCloseTo(CYCLE_SECONDS);
    expect((WALK_SPEED / 2) / cadence(gait, WALK_SPEED / 2)).toBeLessThan(STRIDE);
  });

  it('has longer and slower steps for longer legs', () => {
    const tall = gaitFor(1.2);
    expect(tall.stride).toBeGreaterThan(STRIDE);
    expect(tall.cycle).toBeGreaterThan(CYCLE_SECONDS);
    expect(tall.speed).toBeGreaterThan(WALK_SPEED);
  });

  it('lifts and lands a foot at rest', () => {
    expect([swingTravel(0), swingTravel(1), swingLift(0)]).toEqual([0, 1, 0]);
    expect(swingLift(1)).toBeCloseTo(0);
    expect(swingTravel(0.01)).toBeLessThan(0.001);
    expect(1 - swingTravel(0.99)).toBeLessThan(0.001);
  });
});

describe('the feet', () => {
  const home = (leg: LegName) => ({ x: leg.endsWith('Left') ? 0.2 : -0.2, z: leg.startsWith('front') ? 0.7 : -0.4 });
  const standing = (): Body => ({ x: 0, z: 0, heading: 0, velocity: { x: 0, z: 0 }, turnRate: 0 });

  it('do not move while the dog stands', () => {
    const feet = new Feet(gait, standing(), home);
    feet.update(1 / 60, standing(), home);
    const before = structuredClone(feet.feet);
    for (let i = 0; i < 100; i++) feet.update(1 / 60, standing(), home);
    expect(feet.feet).toEqual(before);
  });

  it('step one stride per cycle and keep the body in the middle of its steps', () => {
    const body = { ...standing(), velocity: { x: 0, z: WALK_SPEED } };
    const feet = new Feet(gait, body, home);
    const landings: number[] = [];
    const offsets: number[] = [];
    let down = true;
    for (let i = 0; i < 1200; i++) {
      body.z += WALK_SPEED / 240;
      feet.update(1 / 240, body, home);
      const foot = feet.feet.hindLeft;
      if (foot.swing === null && !down) landings.push(foot.z);
      down = foot.swing === null;
      if (i > 600 && down) offsets.push(foot.z - body.z - home('hindLeft').z);
    }
    const steps = landings.slice(1).map((z, i) => z - landings[i]!);
    for (const step of steps.slice(2)) expect(step).toBeCloseTo(STRIDE, 1);
    expect(Math.max(...offsets)).toBeCloseTo((STRIDE * DUTY) / 2, 1);
    expect(Math.min(...offsets)).toBeCloseTo((-STRIDE * DUTY) / 2, 1);
  });

  it('step back under a body that was pushed aside, one at a time', () => {
    const body = standing();
    const feet = new Feet(gait, body, home);
    body.x = 0.2;
    for (let i = 0; i < 150; i++) {
      feet.update(1 / 60, body, home);
      expect(LEGS.filter((leg) => feet.feet[leg].swing !== null).length).toBeLessThanOrEqual(2);
    }
    for (const leg of LEGS) expect(feet.feet[leg].x).toBeCloseTo(0.2 + home(leg).x);
  });
});

describe('middleJoint', () => {
  const start = new Vector3(0, 1, 0);
  const forward = new Vector3(0, 0, 1);

  it('keeps both bones at their lengths and bends toward the pole', () => {
    const end = new Vector3(0.1, 0.3, 0.2);
    const joint = new Vector3();
    expect(middleJoint(start, end, 0.45, 0.4, forward, joint)).toBe(0);
    expect(joint.distanceTo(start)).toBeCloseTo(0.45);
    expect(joint.distanceTo(end)).toBeCloseTo(0.4);
    const back = middleJoint(start, end, 0.45, 0.4, forward.clone().negate(), new Vector3());
    expect(back).toBe(0);
    expect(joint.z).toBeGreaterThan(0.1);
  });

  it('straightens toward a point that is too far, and says by how much it misses', () => {
    const joint = new Vector3();
    expect(middleJoint(start, new Vector3(0, -0.5, 0), 0.5, 0.4, forward, joint)).toBeCloseTo(0.6);
    expect(joint.y).toBeCloseTo(0.5);
    expect(joint.z).toBeCloseTo(0);
  });
});
