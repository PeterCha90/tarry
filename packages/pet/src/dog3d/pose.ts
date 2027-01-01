/**
 * What each action does to the body, as plain numbers that can be blended. The legs are not here: they follow from
 * where the body and the feet are. Angles are in radians: pitch positive is nose down, yaw positive is to the dog's
 * left, roll positive is to its right side down. Lengths are in units of the model.
 */
import { clamp, smooth } from './gait.js';

export type ActionName = 'idle' | 'walk' | 'sit' | 'lie' | 'happy' | 'bark' | 'beg' | 'sulk' | 'spin';

const STANDING = {
  /** The middle of the trunk. */
  x: 0,
  y: -0.035,
  z: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  /** The front half of the trunk on top of that. */
  chestPitch: 0,
  chestYaw: 0,
  /** The neck alone; the head keeps its own direction. */
  neckPitch: 0,
  /** The head, from level and straight ahead. */
  headPitch: 0,
  headYaw: 0,
  headRoll: 0,
  /** The root of the tail (positive lifts it) and how much it curls up on its way to the tip. */
  tailLift: -0.1,
  tailCurl: 0,
  tailWag: 0.12,
  /** Wags per second. */
  tailRate: 0.45,
  /** Where the feet belong: apart from the middle, and along the body. */
  frontWidth: 0.185,
  frontZ: 0.7,
  hindWidth: 0.2,
  hindZ: -0.36,
  /** How far the knees and the elbows point outward. */
  kneesOut: 0.1,
  elbowsOut: 0.05,
  /** Turns the front feet about their toes: negative lays the lower leg down. */
  frontFoot: 0,
  hindFoot: 0,
  /** The left front paw in the air: how much, and where. */
  paw: 0,
  pawX: 0.2,
  pawY: 0.5,
  pawZ: 1,
  pawPitch: 0,
  /** How much of a look at something the head follows. */
  look: 1,
};
export type Pose = typeof STANDING;
const KEYS = Object.keys(STANDING) as (keyof Pose)[];

export const standing = (): Pose => ({ ...STANDING });

export function blendInto(pose: Pose, other: Pose, share: number): void {
  for (const key of KEYS) pose[key] += (other[key] - pose[key]) * share;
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

/** The rump is on the ground and the hind feet are tucked in beside it. */
const SIT: Partial<Pose> = {
  y: -0.415,
  z: -0.02,
  pitch: -0.61,
  chestPitch: -0.16,
  neckPitch: -0.05,
  tailLift: 0.3,
  tailCurl: -0.3,
  tailWag: 0.22,
  tailRate: 0.8,
  hindWidth: 0.27,
  hindZ: 0.06,
  kneesOut: 0.5,
  frontZ: 0.68,
  frontWidth: 0.15,
};
/** On its belly, the front legs stretched out ahead. */
const LIE: Partial<Pose> = {
  y: -0.53,
  pitch: -0.05,
  chestPitch: -0.12,
  neckPitch: 0,
  tailLift: -0.2,
  tailCurl: -0.35,
  tailWag: 0.12,
  tailRate: 0.4,
  hindWidth: 0.29,
  hindZ: -0.2,
  kneesOut: 0.35,
  frontZ: 1.12,
  frontWidth: 0.17,
  frontFoot: -0.3,
  elbowsOut: 0.3,
};

/** Seconds one round of a repeating action takes. */
export const BARK_SECONDS = 1.5;
export const SPIN_SECONDS = 2.9;

export const ACTIONS: Record<ActionName, { blend: number; pose(t: number): Pose }> = {
  idle: {
    blend: 0.35,
    pose(t) {
      const pose = standing();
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
    blend: 0.3,
    pose() {
      return { ...standing(), y: -0.055, frontWidth: 0.145, hindWidth: 0.155, frontZ: 0.69, hindZ: -0.35, headPitch: 0.05, tailWag: 0.17, tailRate: 1.19, tailLift: -0.05 };
    },
  },
  sit: {
    blend: 0.4,
    pose(t) {
      const pose = { ...standing(), ...SIT };
      breathe(pose, t);
      pose.x += 0.008 * wave(t, 6.7);
      return pose;
    },
  },
  lie: {
    blend: 0.4,
    pose(t) {
      const pose = { ...standing(), ...LIE };
      breathe(pose, t, 1.3);
      return pose;
    },
  },
  happy: {
    blend: 0.25,
    pose(t) {
      const pose = standing();
      // Two little bounces on bent legs, then a breath.
      const beat = t % 1.15;
      const bounce = bump(beat, 0, 0.42) + bump(beat, 0.42, 0.84);
      pose.y += -0.1 * bounce + 0.015;
      pose.pitch = 0.05 * bump(beat, 0, 0.84) - 0.03;
      pose.yaw = 0.07 * wave(t, 0.36);
      pose.chestYaw = -0.09 * wave(t, 0.36);
      pose.headPitch = -0.12 - 0.08 * bounce;
      pose.headRoll = 0.12 * wave(t, 2.3);
      pose.tailWag = 0.62;
      pose.tailRate = 2.8;
      pose.tailLift = 0.08;
      return pose;
    },
  },
  bark: {
    blend: 0.2,
    pose(t) {
      const pose = standing();
      // Two barks: gathered low, then the head goes up and forward and the body kicks after it.
      const beat = t % BARK_SECONDS;
      const gather = bump(beat, 0, 0.2) + bump(beat, 0.38, 0.56);
      const shout = bump(beat, 0.12, 0.36) + bump(beat, 0.5, 0.76);
      pose.y += -0.05 - 0.035 * gather + 0.045 * shout;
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
    pose(t) {
      const pose = { ...standing(), ...SIT };
      breathe(pose, t);
      // Three strokes of the paw, then it hangs a moment.
      const beat = t % 2.4;
      const stroke = beat < 1.65 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * beat) / 0.55) : 0;
      pose.x = -0.035;
      pose.roll = 0.05;
      pose.paw = 1;
      pose.pawX = 0.17;
      pose.pawY = 0.4 + 0.32 * stroke;
      pose.pawZ = 1.02 + 0.1 * stroke;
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
    pose(t) {
      const pose = { ...standing(), ...LIE };
      // A deep breath in, and a sigh.
      const beat = t % 6;
      const sigh = beat < 2 ? smooth(beat / 2) : 1 - smooth(clamp((beat - 2) / 0.9, 0, 1));
      pose.y += 0.018 * sigh;
      pose.chestPitch = -0.04 - 0.03 * sigh;
      pose.neckPitch = 0.8 - 0.05 * sigh;
      pose.headPitch = 0.1 - 0.05 * sigh;
      pose.headRoll = 0.06;
      pose.tailLift = -0.6;
      pose.tailCurl = -0.45;
      pose.tailWag = 0.02;
      pose.look = 0.25;
      return pose;
    },
  },
  spin: {
    blend: 0.25,
    pose() {
      // Nose toward its own tail. The turning itself is done by the heading.
      return { ...standing(), y: -0.08, chestYaw: 0.2, headYaw: 0.5, headPitch: 0.1, frontWidth: 0.16, tailWag: 0.35, tailRate: 2.2, look: 0 };
    },
  },
};
