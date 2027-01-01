/**
 * The timing of the walk. A dog walks in four beats: left hind, left front, right hind, right front, a quarter of
 * a cycle apart, and every foot is on the ground for `DUTY` of the cycle. Lengths are in units of the model, in
 * which the dog is 2.6 long from nose to tail and 1.3 high at the top of its head.
 */
import type { LegName } from './bones.js';

export const DUTY = 0.625;
export const LEG_PHASE: Record<LegName, number> = { hindLeft: 0, frontLeft: 0.25, hindRight: 0.5, frontRight: 0.75 };

/** Ground covered in one cycle at full speed, and how long that cycle takes. */
export const STRIDE = 1.1;
export const CYCLE_SECONDS = 0.84;
export const WALK_SPEED = STRIDE / CYCLE_SECONDS;
/** Slower, the steps get shorter more than they get rarer. This share of the cadence is left near standstill. */
const SLOW_CADENCE = 0.65;

/** Cycles per second at this speed. The stride is what is left: speed / cadence. */
export function cadence(speed: number): number {
  const share = Math.min(speed / WALK_SPEED, 2);
  return (SLOW_CADENCE + (1 - SLOW_CADENCE) * share) / CYCLE_SECONDS;
}

export const fraction = (value: number) => value - Math.floor(value);
export const smooth = (u: number) => u * u * (3 - 2 * u);
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How far a leg is through its own cycle: 0 as it lands, `DUTY` as it leaves the ground. */
export const legPhase = (leg: LegName, phase: number) => fraction(phase - LEG_PHASE[leg]);

/** Share of the way from lift-off to landing. It starts and ends at rest, so a foot neither jerks nor skids. */
export const swingTravel = (s: number) => smooth(clamp(s, 0, 1));
/** Share of the full lift. It rises faster than it comes down. */
export const swingLift = (s: number) => Math.sin(Math.PI * clamp(s, 0, 1) ** 0.8) ** 1.4;

export interface Sway {
  /** Heights added at the hips and at the shoulders. */
  hips: number;
  shoulders: number;
  /** Toward the side that carries the weight. */
  side: number;
  /** In radians. Yaw brings the hip (and against it the shoulder) of the leg that swings forward. */
  hipYaw: number;
  shoulderYaw: number;
  hipRoll: number;
  shoulderRoll: number;
}

const wave = (phase: number, peak: number) => Math.cos(2 * Math.PI * (phase - peak));

/** What the trunk does during a full-speed walk. */
export function bodySway(phase: number): Sway {
  // Each end of the body is highest when one of its legs stands upright, in the middle of its stance.
  const hindMiddle = DUTY / 2;
  const frontMiddle = LEG_PHASE.frontLeft + DUTY / 2;
  return {
    hips: 0.026 * wave(2 * phase, 2 * hindMiddle),
    shoulders: 0.023 * wave(2 * phase, 2 * frontMiddle),
    side: 0.028 * wave(phase, (hindMiddle + frontMiddle) / 2),
    // The left hind foot is farthest forward as it lands, at 0; yaw to the right (negative) brings the left hip forward.
    hipYaw: -0.075 * wave(phase, 0),
    shoulderYaw: -0.06 * wave(phase, LEG_PHASE.frontLeft),
    // The hip over the leg in the air sinks.
    hipRoll: -0.05 * wave(phase, hindMiddle + 0.5),
    shoulderRoll: -0.04 * wave(phase, frontMiddle + 0.5),
  };
}
