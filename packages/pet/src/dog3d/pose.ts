/**
 * What each action does to the body, as plain numbers that can be blended. The legs are not here: they follow from
 * where the body and the feet are. Angles are in radians: pitch positive is nose down, yaw positive is to the dog's
 * left, roll positive is to its right side down. Lengths are in units of the model and come from its `Build`.
 */
import { LIE_CHEST, SIT_CHEST, type Build } from './build.js';
import { clamp, smooth } from './gait.js';

export type ActionName = 'idle' | 'walk' | 'sit' | 'lie' | 'happy' | 'bark' | 'beg' | 'sulk' | 'spin';

export interface Pose {
  /** Heights of the hip and shoulder joints. The trunk lies between them. */
  hips: number;
  shoulders: number;
  /** Shifts of the whole trunk, and turns of it about its middle. */
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** The front half of the trunk on top of that. */
  chestPitch: number;
  chestYaw: number;
  /** The neck alone; the head keeps its own direction. */
  neckPitch: number;
  /** The head, from level and straight ahead. */
  headPitch: number;
  headYaw: number;
  headRoll: number;
  /** The root of the tail (positive lifts it) and how much it curls up on its way to the tip. */
  tailLift: number;
  tailCurl: number;
  /** 1 holds the root of the tail a little below level, whatever the trunk does, so that it lies on the floor. */
  tailFloor: number;
  tailWag: number;
  /** Wags per second. */
  tailRate: number;
  /** Where the feet belong: apart from the middle, and along the body. */
  frontWidth: number;
  frontZ: number;
  hindWidth: number;
  hindZ: number;
  /** How far the knees and the elbows point outward. */
  kneesOut: number;
  elbowsOut: number;
  /** 1 lays the foot down up to the hock or the wrist. */
  frontFlat: number;
  hindFlat: number;
  /** The left front paw in the air: how much, and where. */
  paw: number;
  pawX: number;
  pawY: number;
  pawZ: number;
  pawPitch: number;
  /** How much of a look at something the head follows. */
  look: number;
}

export function standing(b: Build): Pose {
  return {
    ...b.stand,
    x: 0,
    y: 0,
    z: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    chestPitch: 0,
    chestYaw: 0,
    neckPitch: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    tailLift: -0.06,
    tailCurl: 0,
    tailFloor: 0,
    tailWag: 0.14,
    tailRate: 0.45,
    frontWidth: 0.92 * b.frontWidth,
    frontZ: b.frontZ,
    hindWidth: 0.9 * b.hindWidth,
    hindZ: b.hindZ,
    kneesOut: 0.1,
    elbowsOut: 0.05,
    frontFlat: 0,
    hindFlat: 0,
    paw: 0,
    pawX: b.frontWidth,
    pawY: 0.6 * b.shoulders.y,
    pawZ: b.shoulders.z + 0.3,
    pawPitch: 0,
    look: 1,
  };
}

export function blendInto(pose: Pose, other: Pose, share: number): void {
  for (const key of Object.keys(pose) as (keyof Pose)[]) pose[key] += (other[key] - pose[key]) * share;
}

const wave = (t: number, seconds: number, shift = 0) => Math.sin(2 * Math.PI * (t / seconds + shift));
/** 0 outside of `from`..`to`, rising to 1 in the middle. */
const bump = (t: number, from: number, to: number) => (t <= from || t >= to ? 0 : Math.sin((Math.PI * (t - from)) / (to - from)) ** 2);

const breathe = (pose: Pose, t: number, size = 1) => {
  const breath = wave(t, 3.1);
  pose.y += 0.006 * size * breath;
  pose.chestPitch -= 0.014 * size * breath;
  pose.headPitch += 0.012 * size * wave(t, 3.1, -0.12);
};

/** The rump is on the ground and the hind legs are folded beside it, the feet flat up to the hocks. */
const sitting = (b: Build): Pose => ({
  ...standing(b),
  ...b.sit,
  chestPitch: SIT_CHEST,
  neckPitch: 0.22,
  tailLift: 0,
  tailFloor: 1,
  tailWag: 0.22,
  tailRate: 0.8,
  hindWidth: 1.12 * b.hindWidth,
  hindZ: b.sitHindZ,
  hindFlat: 1,
  kneesOut: 0.45,
  frontWidth: 0.78 * b.frontWidth,
});

/** On its belly like a sphinx: the front legs stretched out ahead, the hind legs folded along the flanks. */
const lying = (b: Build): Pose => ({
  ...standing(b),
  ...b.lie,
  chestPitch: LIE_CHEST,
  tailLift: 0,
  tailFloor: 1,
  tailWag: 0.12,
  tailRate: 0.4,
  hindWidth: 1.25 * b.hindWidth,
  hindZ: b.lieHindZ,
  hindFlat: 1,
  kneesOut: 0.3,
  frontZ: b.lieFrontZ,
  frontWidth: 0.85 * b.frontWidth,
  frontFlat: 1,
  elbowsOut: 0.3,
});

/** Seconds one round of a repeating action takes. */
export const BARK_SECONDS = 1.5;
export const SPIN_SECONDS = 2.9;

export const ACTIONS: Record<ActionName, { blend: number; pose(t: number, b: Build): Pose }> = {
  idle: {
    blend: 0.35,
    pose(t, b) {
      const pose = standing(b);
      breathe(pose, t);
      // The weight goes from leg to leg, out of step so that it never looks like a loop.
      const lean = 0.6 * wave(t, 7.3) + 0.4 * wave(t, 4.7, 0.3);
      pose.x = 0.022 * lean;
      pose.roll = -0.022 * lean;
      pose.yaw = 0.02 * wave(t, 8.9);
      pose.z = 0.012 * wave(t, 6.1);
      return pose;
    },
  },
  walk: {
    blend: 0.4,
    pose(_, b) {
      return {
        ...standing(b),
        ...b.walk,
        frontWidth: 0.74 * b.frontWidth,
        hindWidth: 0.72 * b.hindWidth,
        hindZ: b.walkHindZ,
        headPitch: 0.04,
        tailWag: 0.2,
        tailRate: 1 / b.gait.cycle,
        tailLift: -0.03,
      };
    },
  },
  sit: {
    blend: 0.4,
    pose(t, b) {
      const pose = sitting(b);
      breathe(pose, t);
      pose.x += 0.008 * wave(t, 6.7);
      return pose;
    },
  },
  lie: {
    blend: 0.4,
    pose(t, b) {
      const pose = lying(b);
      breathe(pose, t, 1.3);
      return pose;
    },
  },
  happy: {
    blend: 0.25,
    pose(t, b) {
      const pose = standing(b);
      // Two little bounces on bent legs, then a breath.
      const beat = t % 1.15;
      const bounce = bump(beat, 0, 0.42) + bump(beat, 0.42, 0.84);
      pose.y = 0.01 - 0.11 * b.hips.y * bounce;
      pose.pitch = 0.05 * bump(beat, 0, 0.84) - 0.03;
      pose.yaw = 0.07 * wave(t, 0.36);
      pose.chestYaw = -0.09 * wave(t, 0.36);
      pose.headPitch = -0.1 - 0.08 * bounce;
      pose.headRoll = 0.12 * wave(t, 2.3);
      pose.tailWag = 0.62;
      pose.tailRate = 2.8;
      pose.tailLift = 0.08;
      return pose;
    },
  },
  bark: {
    blend: 0.2,
    pose(t, b) {
      const pose = standing(b);
      // Two barks: gathered low, then the head goes up and forward and the body kicks after it.
      const beat = t % BARK_SECONDS;
      const gather = bump(beat, 0, 0.2) + bump(beat, 0.38, 0.56);
      const shout = bump(beat, 0.12, 0.36) + bump(beat, 0.5, 0.76);
      pose.y = -0.05 - 0.035 * gather + 0.045 * shout;
      pose.z = -0.03 - 0.03 * gather + 0.07 * shout;
      pose.pitch = 0.06 - 0.1 * shout;
      pose.chestPitch = -0.1 * shout;
      pose.neckPitch = 0.16 * gather - 0.05 * shout;
      pose.headPitch = 0.14 * gather - 0.42 * shout;
      pose.tailLift = 0.15;
      pose.tailWag = 0.18;
      pose.tailRate = 2;
      return pose;
    },
  },
  beg: {
    blend: 0.4,
    pose(t, b) {
      const pose = sitting(b);
      breathe(pose, t);
      // Three strokes of the paw, then it hangs a moment.
      const beat = t % 2.4;
      const stroke = beat < 1.65 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * beat) / 0.55) : 0;
      const reach = b.legs.frontLeft.upper + b.legs.frontLeft.lower;
      pose.x = -0.035;
      pose.roll = 0.05;
      pose.paw = 1;
      pose.pawX = 1.15 * b.frontWidth;
      pose.pawY = (0.5 + 0.42 * stroke) * b.shoulders.y;
      pose.pawZ = b.shoulders.z + (0.5 + 0.18 * stroke) * reach;
      pose.pawPitch = 0.75 - 0.7 * stroke;
      pose.headPitch = -0.14;
      pose.headRoll = 0.14 + 0.05 * wave(t, 2.4);
      pose.tailWag = 0.4;
      pose.tailRate = 1.7;
      return pose;
    },
  },
  sulk: {
    blend: 0.4,
    pose(t, b) {
      const pose = lying(b);
      // A deep breath in, and a sigh.
      const beat = t % 6;
      const sigh = beat < 2 ? smooth(beat / 2) : 1 - smooth(clamp((beat - 2) / 0.9, 0, 1));
      pose.y = 0.018 * sigh;
      pose.chestPitch = 0.02 - 0.03 * sigh;
      pose.neckPitch = 0.8 - 0.05 * sigh;
      pose.headPitch = 0.1 - 0.05 * sigh;
      pose.headRoll = 0.06;
      pose.tailCurl = -0.45;
      pose.tailWag = 0.02;
      pose.look = 0.25;
      return pose;
    },
  },
  spin: {
    blend: 0.25,
    pose(_, b) {
      // Nose toward its own tail. The turning itself is done by the heading.
      return {
        ...standing(b),
        ...b.walk,
        y: -0.02 * b.hips.y,
        chestYaw: 0.2,
        headYaw: 0.5,
        headPitch: 0.1,
        frontWidth: 0.85 * b.frontWidth,
        tailWag: 0.35,
        tailRate: 2.2,
        look: 0,
      };
    },
  },
};
