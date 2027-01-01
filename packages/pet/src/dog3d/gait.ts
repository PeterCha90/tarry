/**
 * The timing of the walk. A dog walks in four beats: left hind, left front, right hind, right front, a quarter of
 * a cycle apart, and every foot is on the ground for `DUTY` of the cycle.
 */
import type { LegName } from './bones.js';

export const DUTY = 0.625;
export const LEG_PHASE: Record<LegName, number> = { hindLeft: 0, frontLeft: 0.25, hindRight: 0.5, frontRight: 0.75 };

export interface Gait {
  /** Ground covered in one cycle at full speed, and how long that cycle takes. */
  stride: number;
  cycle: number;
  speed: number;
}

/** The walk of a dog with hips this high. Longer legs take longer steps, and swing slower, like any pendulum. */
export function gaitFor(hipHeight: number): Gait {
  const stride = 1.16 * hipHeight;
  const cycle = 0.84 * Math.sqrt(hipHeight);
  return { stride, cycle, speed: stride / cycle };
}

/**
 * The run is a trot: the diagonal pairs move together, and for a moment in each half of a cycle no foot is down. A
 * `run` between 0 (the walk) and 1 (the trot) changes over from one to the other.
 */
export const RUN_DUTY = 0.43;
/** `frontRight` is a whole cycle on, which is the same beat, so that the change from the walk goes the short way. */
export const RUN_PHASE: Record<LegName, number> = { hindLeft: 0, frontLeft: 0.5, hindRight: 0.5, frontRight: 1 };
export const dutyAt = (run: number) => DUTY + (RUN_DUTY - DUTY) * run;

/** The trot of a dog with hips this high. */
export function trotFor(hipHeight: number): Gait {
  const stride = 1.5 * hipHeight;
  const cycle = 0.52 * Math.sqrt(hipHeight);
  return { stride, cycle, speed: stride / cycle };
}

/** Slower, the steps get shorter more than they get rarer. This share of the cadence is left near standstill. */
const SLOW_CADENCE = 0.65;

/** Cycles per second at this speed. The stride is what is left: speed / cadence. */
export function cadence(gait: Gait, speed: number): number {
  const share = Math.min(speed / gait.speed, 2);
  return (SLOW_CADENCE + (1 - SLOW_CADENCE) * share) / gait.cycle;
}

export const fraction = (value: number) => value - Math.floor(value);
export const smooth = (u: number) => u * u * (3 - 2 * u);
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How far a leg is through its own cycle: 0 as it lands, `DUTY` as it leaves the ground. */
export const legPhase = (leg: LegName, phase: number, run = 0) => fraction(phase - (LEG_PHASE[leg] + (RUN_PHASE[leg] - LEG_PHASE[leg]) * run));

/** Share of the way from lift-off to landing. It starts and ends at rest, so a foot neither jerks nor skids. */
export const swingTravel = (s: number) => smooth(clamp(s, 0, 1));
/** Share of the full lift. It rises faster than it comes down. */
export const swingLift = (s: number) => Math.sin(Math.PI * clamp(s, 0, 1) ** 0.8) ** 1.4;

export interface Sway {
  /** Heights added at the hips and at the shoulders, as shares of the height of the hips. */
  hips: number;
  shoulders: number;
  /** Toward the side that carries the weight, as such a share. */
  side: number;
  /** In radians. Yaw brings the hip (and against it the shoulder) of the leg that swings forward. */
  hipYaw: number;
  shoulderYaw: number;
  hipRoll: number;
  shoulderRoll: number;
  /** The back arches and hollows, twice per cycle. */
  arch: number;
  nod: number;
}

const wave = (phase: number, peak: number) => Math.cos(2 * Math.PI * (phase - peak));

/** What the trunk does during a full-speed walk. */
export function bodySway(phase: number): Sway {
  // Each end of the body is highest when one of its legs stands upright, in the middle of its stance.
  const hindMiddle = DUTY / 2;
  const frontMiddle = LEG_PHASE.frontLeft + DUTY / 2;
  return {
    hips: 0.032 * wave(2 * phase, 2 * hindMiddle),
    shoulders: 0.03 * wave(2 * phase, 2 * frontMiddle),
    side: 0.034 * wave(phase, (hindMiddle + frontMiddle) / 2),
    // The left hind foot is farthest forward as it lands, at 0; yaw to the right (negative) brings the left hip forward.
    hipYaw: -0.11 * wave(phase, 0),
    shoulderYaw: -0.1 * wave(phase, LEG_PHASE.frontLeft),
    // The hip over the leg in the air sinks.
    hipRoll: -0.075 * wave(phase, hindMiddle + 0.5),
    shoulderRoll: -0.06 * wave(phase, frontMiddle + 0.5),
    arch: 0.045 * wave(2 * phase, 0.1),
    nod: 0.05 * wave(2 * phase, 0.24),
  };
}

/** What the trunk does during a trot: it is highest while no foot is down, twice a cycle, and hardly sways. */
export function runSway(phase: number): Sway {
  const up = wave(2 * phase, RUN_DUTY + 0.5);
  return {
    hips: 0.034 * up,
    shoulders: 0.038 * up,
    side: 0.008 * wave(phase, 0.22),
    hipYaw: -0.05 * wave(phase, 0),
    shoulderYaw: 0.045 * wave(phase, 0),
    hipRoll: -0.02 * wave(phase, 0.72),
    shoulderRoll: -0.02 * wave(phase, 0.22),
    arch: 0.03 * wave(2 * phase, 0.2),
    nod: 0.035 * wave(2 * phase, 0.15),
  };
}

export function swayAt(phase: number, run: number): Sway {
  const walk = bodySway(phase);
  if (!run) return walk;
  const trot = runSway(phase);
  for (const key of Object.keys(walk) as (keyof Sway)[]) walk[key] += (trot[key] - walk[key]) * run;
  return walk;
}
