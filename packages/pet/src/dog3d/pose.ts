/**
 * What each action does to the body, as plain numbers that can be blended. The legs are not here: they follow from
 * where the body and the feet are. Angles are in radians: pitch positive is nose down, yaw positive is to the dog's
 * left, roll positive is to its right side down. Lengths are in units of the model and come from its `Build`.
 */
import { LIE_CHEST, SIT_CHEST, type Build } from './build.js';
import { clamp, smooth } from './gait.js';

export type ActionName = 'idle' | 'walk' | 'sit' | 'lie' | 'happy' | 'bark' | 'beg' | 'sulk' | 'spin' | 'pant' | 'speak' | 'held' | 'fall' | 'crouch' | 'startle'
  /** A trot, faster than the walk. */
  | 'run'
  /** Walking or trotting with something in the mouth: the head level and high, not looking round. */
  | 'carry'
  /** Watching something come in, then snapping at it `CATCH.peak` seconds after it began. */
  | 'catch'
  | 'chew'
  /** The front end goes down until the mouth is at the ground, and comes up again, on the times of `PICK`. */
  | 'pickup'
  /** As `pickup`, and it looks up at what it looks at afterwards. */
  | 'drop';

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
  /** The front paws in the air: how much, how far to their sides, and where the left and the right one are. Heights are from the middle of the head. */
  paw: number;
  pawX: number;
  pawLeftY: number;
  pawLeftZ: number;
  pawLeftPitch: number;
  pawRightY: number;
  pawRightZ: number;
  pawRightPitch: number;
  /** The hips swing against the tail with every wag, in radians. */
  hipSway: number;
  /** 1 lays the chin on the ground. */
  chin: number;
  /** 1 lets the legs hang in the air. `leap` stretches them out to the front and the back. */
  hang: number;
  leap: number;
  /** 1 hangs the dog by its scruff. */
  grab: number;
  /** How much of a look at something the head follows. */
  look: number;
  /** The front paws off the ground, as a share of the height of the shoulders. */
  lift: number;
  /** 1 takes the neck down until the mouth is at the ground. */
  reach: number;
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
    pawLeftY: -b.headMiddle - b.chin,
    pawLeftZ: b.shoulders.z + 0.3,
    pawLeftPitch: 0,
    pawRightY: -b.headMiddle - b.chin,
    pawRightZ: b.shoulders.z + 0.3,
    pawRightPitch: 0,
    hipSway: 0,
    chin: 0,
    hang: 0,
    leap: 0,
    grab: 0,
    look: 1,
    lift: 0,
    reach: 0,
  };
}

/** When, as shares of a blend, the front end, the hind end and the rest of the dog go from one pose to the next. */
export interface Stages {
  front?: readonly [number, number];
  hind?: readonly [number, number];
  rest?: readonly [number, number];
  /** How long after the front end begins to move the front feet step to their new places. */
  step?: number;
}
/** Getting up, the chest rises before the front feet go back under it. */
export const UP: Stages = { step: 0.4 };
type Key = keyof Pose;
const FRONT = new Set<Key>(['shoulders', 'chestPitch', 'neckPitch', 'chin', 'elbowsOut', 'frontFlat', 'lift', 'reach']);
const HIND = new Set<Key>(['hips', 'kneesOut', 'hindFlat', 'tailFloor']);
const FRONT_HOME = new Set<Key>(['frontWidth', 'frontZ']);
const HIND_HOME = new Set<Key>(['hindWidth', 'hindZ']);

/**
 * The feet get their new places at once, when the turn of their end comes: each then goes there in one step, and
 * does not run after a place that is still moving.
 */
export function blendInto(pose: Pose, other: Pose, share: number, { front = [0, 1], hind = [0, 1], rest = [0, 1], step = 0 }: Stages = {}): void {
  for (const key of Object.keys(pose) as Key[]) {
    const [from, to] = FRONT.has(key) || FRONT_HOME.has(key) ? front : HIND.has(key) || HIND_HOME.has(key) ? hind : rest;
    const u = FRONT_HOME.has(key) || HIND_HOME.has(key) ? Number(share > from + (FRONT_HOME.has(key) ? step : 0) || share === 1) : smooth(clamp((share - from) / (to - from), 0, 1));
    pose[key] += (other[key] - pose[key]) * u;
  }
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
  // Chin up and forward, or the collar is hidden from the front.
  neckPitch: 0.65,
  headPitch: -0.3,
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

/** A dog lies down with its front end first, and the hips follow. */
const DOWN: Stages = { front: [0.04, 0.62], hind: [0.42, 1], rest: [0, 0.7] };

/** The hind feet step under the hips before these come down on them. */
const SIT: Stages = { hind: [0.08, 1] };

/** Seconds one round of a repeating action takes. */
export const BARK_SECONDS = 1.5;
export const SPIN_SECONDS = 2.9;
/**
 * Begging: how high a paw goes at the top and the bottom of a stroke, from the middle of the face as shares of half its
 * height (1 is the top of the head, -1 the chin), and how many strokes the two paws make together.
 */
export const BEG = {
  high: 0.85,
  low: -1.05,
  strokesPerSecond: 2.4,
  /** How steep the trunk is, as the sine of its angle. */
  upright: 0.93,
  /** To the sides in widths of the stance, and ahead of the chest and the scoop in lengths of the leg. */
  apart: 1.8,
  ahead: 0.46,
  scoop: 0.16,
};
/** From one sigh of a sulking dog to the next. */
const SIGH_SECONDS = 8;

/**
 * The catch, in seconds from when it begins: it waits with its weight back, starts up at `snap`, has its mouth highest
 * at `peak`, and is down again at `end`. What is thrown to it has to arrive at `peak`.
 */
export const CATCH = { snap: 0.6, peak: 0.8, end: 1.2 };
/** Going down to the ground and up again: at the ground at `down`, there for `hold`, up again in `rise`. Seconds. */
export const PICK = { down: 0.55, hold: 0.16, rise: 0.5 };
/** How long a dog chews a treat, and one of its little nods. */
export const CHEW = { seconds: 1.3, nod: 0.29 };

/** The front end down and the mouth at the ground. `e` is how far. */
const dipped = (b: Build, e: number): Pose => {
  const pose = standing(b);
  pose.shoulders = (1 - 0.46 * e) * b.stand.shoulders;
  pose.hips = (1 - 0.06 * e) * b.stand.hips;
  pose.z = -0.05 * b.hips.y * e;
  pose.chestPitch = 0.12 * e;
  pose.headPitch = 0.9 * e;
  pose.reach = e;
  pose.frontWidth *= 1 + 0.15 * e;
  pose.elbowsOut = 0.05 + 0.25 * e;
  pose.tailLift = -0.06 + 0.3 * e;
  pose.tailWag = 0.3;
  pose.tailRate = 1.6;
  pose.look = 0;
  return pose;
};
const dip = (t: number) => (t < PICK.down + PICK.hold ? smooth(clamp(t / PICK.down, 0, 1)) : 1 - smooth(clamp((t - PICK.down - PICK.hold) / PICK.rise, 0, 1)));

/** Legs of a dog that walks or trots. */
const striding = (b: Build): Pose => ({
  ...standing(b),
  ...b.walk,
  frontWidth: 0.74 * b.frontWidth,
  hindWidth: 0.72 * b.hindWidth,
  hindZ: b.walkHindZ,
});

export const ACTIONS: Record<ActionName, { blend: number; stages?: Stages; pose(t: number, b: Build): Pose }> = {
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
    blend: 0.65,
    stages: SIT,
    pose(t, b) {
      const pose = sitting(b);
      breathe(pose, t);
      pose.x += 0.008 * wave(t, 6.7);
      return pose;
    },
  },
  lie: {
    blend: 1.15,
    stages: DOWN,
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
      pose.hipSway = 0.15;
      pose.headPitch = -0.1 - 0.08 * bounce;
      pose.headRoll = 0.12 * wave(t, 2.3);
      pose.tailWag = 0.7;
      pose.tailRate = 2.6;
      pose.tailLift = 0.12;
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
    blend: 0.8,
    stages: SIT,
    pose(t, b) {
      const pose = sitting(b);
      breathe(pose, t);
      // Up on its seat with the chest free. The seat stays where it is, so the chest comes back over it.
      const { y, z } = b.shoulders;
      const trunk = Math.hypot(y - b.hips.y, z - b.hips.z);
      const along = (shoulders: number) => Math.sqrt(Math.max(0, trunk ** 2 - (shoulders - b.sit.hips) ** 2));
      pose.shoulders = b.sit.hips + BEG.upright * trunk;
      pose.z = along(pose.shoulders) - along(b.sit.shoulders);

      // Both paws scoop at the air by turns: up close to the body, then forward and down.
      const reach = b.legs.frontLeft.upper + b.legs.frontLeft.lower;
      const face = b.headMiddle + b.chin;
      const paw = (shift: number) => {
        const turn = (BEG.strokesPerSecond / 2) * t + shift;
        const up = 0.5 - 0.5 * Math.cos(2 * Math.PI * turn);
        return {
          y: (BEG.low + (BEG.high - BEG.low) * up) * face,
          z: z + pose.z + (BEG.ahead - BEG.scoop * Math.sin(2 * Math.PI * turn)) * reach,
          pitch: 0.75 - 0.95 * up,
        };
      };
      const [left, right] = [paw(0), paw(0.5)];
      pose.paw = 1;
      pose.pawX = BEG.apart * b.frontWidth;
      [pose.pawLeftY, pose.pawLeftZ, pose.pawLeftPitch] = [left.y, left.z, left.pitch];
      [pose.pawRightY, pose.pawRightZ, pose.pawRightPitch] = [right.y, right.z, right.pitch];
      pose.elbowsOut = 0.35;
      // The body goes a little with the paws.
      pose.roll = 0.025 * wave(t, 2 / BEG.strokesPerSecond, 0.25);
      pose.headPitch = -0.1;
      pose.headRoll = 0.13 + 0.04 * wave(t, 2.9);
      pose.tailWag = 0.45;
      pose.tailRate = 1.8;
      pose.hipSway = 0.02;
      // Not far to a side, or the muzzle gets in the way of a paw.
      pose.look = 0.2;
      return pose;
    },
  },
  sulk: {
    blend: 1.3,
    stages: DOWN,
    pose(t, b) {
      const pose = lying(b);
      const reach = b.legs.frontLeft.upper + b.legs.frontLeft.lower;
      // Flat on the floor, the chin between the paws. Slow breaths, and now and then a deep one and a sigh.
      const beat = (t + 4) % SIGH_SECONDS;
      const sigh = beat < 1.8 ? smooth(beat / 1.8) : 1 - smooth(clamp((beat - 1.8) / 0.8, 0, 1));
      pose.shoulders = b.flat.shoulders + 0.05 * b.hips.y * sigh;
      pose.y = 0.006 * wave(t, 5.5) + 0.012 * sigh;
      pose.chestPitch = 0.04 - 0.05 * sigh;
      pose.chin = 1 - 0.16 * sigh;
      pose.headPitch = 0.02 - 0.08 * sigh;
      pose.headRoll = 0.1;
      pose.frontWidth = 1.35 * b.frontWidth;
      // Back by as much as the head reaches forward, to stay in the middle.
      const back = 0.2 * b.hips.y;
      pose.z = -back;
      pose.frontZ = b.lieFrontZ + 0.03 * reach - back;
      pose.hindZ = b.lieHindZ - back;
      pose.elbowsOut = 1;
      pose.tailLift = -0.12;
      pose.tailCurl = -0.9;
      pose.tailWag = 0.015;
      pose.look = 0.7;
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
  pant: {
    blend: 0.4,
    pose(t, b) {
      const pose = standing(b);
      // Short, shallow breaths after a walk. The mouth has no bones, so it is all in the chest and the head.
      const breath = wave(t, 0.34);
      pose.y = 0.008 * breath;
      pose.chestPitch = -0.022 * breath;
      pose.headPitch = -0.1 + 0.035 * wave(t, 0.34, -0.15);
      pose.tailWag = 0.42;
      pose.tailRate = 1.7;
      pose.tailLift = 0.05;
      pose.hipSway = 0.06;
      return pose;
    },
  },
  speak: {
    blend: 0.65,
    stages: SIT,
    pose(t, b) {
      const pose = sitting(b);
      breathe(pose, t);
      // It sits first, then barks twice in each round.
      const beat = t < 0.8 ? 0 : (t - 0.8) % BARK_SECONDS;
      const gather = bump(beat, 0, 0.2) + bump(beat, 0.38, 0.56);
      const shout = bump(beat, 0.12, 0.36) + bump(beat, 0.5, 0.76);
      pose.chestPitch += 0.03 * gather - 0.07 * shout;
      pose.shoulders += 0.03 * b.hips.y * (shout - gather);
      pose.neckPitch += 0.2 * gather - 0.12 * shout;
      pose.headPitch += 0.16 * gather - 0.4 * shout;
      pose.tailWag = 0.4;
      pose.tailRate = 1.8;
      pose.look = 0.6;
      return pose;
    },
  },
  held: {
    blend: 0.3,
    pose(t, b) {
      const pose = standing(b);
      // Carried by the scruff: everything hangs from there, and the head drops forward.
      const trunk = Math.hypot(b.shoulders.y - b.hips.y, b.shoulders.z - b.hips.z);
      pose.hips = pose.shoulders - 0.93 * trunk;
      pose.chestPitch = 0.3;
      pose.neckPitch = 0.75;
      pose.headPitch = 0.34 + 0.02 * wave(t, 2.6);
      pose.elbowsOut = 0.15;
      pose.kneesOut = 0.25;
      pose.hang = 1;
      pose.grab = 1;
      pose.tailLift = -0.5;
      pose.tailCurl = -0.35;
      pose.tailWag = 0.05;
      pose.tailRate = 0.7;
      pose.look = 0.35;
      return pose;
    },
  },
  fall: {
    blend: 0.24,
    pose(t, b) {
      const pose = standing(b);
      // Nose up as it leaves the ground, then down to where it will land. What is loose stays behind, above it.
      const over = smooth(clamp(t / 0.45, 0, 1));
      pose.pitch = -0.2 + 0.42 * over;
      pose.chestPitch = -0.06;
      pose.headPitch = -0.12 + 0.3 * over;
      pose.hang = 1;
      pose.leap = 1;
      pose.tailLift = 0.25 + 0.4 * over;
      pose.tailCurl = 0.25 * over;
      pose.tailWag = 0;
      pose.look = 0.2;
      return pose;
    },
  },
  crouch: {
    blend: 0.28,
    pose(t, b) {
      const pose = standing(b);
      // Gathered on bent legs, looking down at where to go.
      pose.hips = 0.8 * b.hips.y;
      pose.shoulders = 0.78 * b.shoulders.y;
      pose.z = -0.06 * b.hips.y;
      pose.neckPitch = 0.3;
      pose.headPitch = 0.34;
      pose.hipSway = 0.05 * smooth(clamp(t / 0.3, 0, 1));
      pose.tailWag = 0.1;
      pose.tailRate = 2.4;
      pose.look = 0;
      return pose;
    },
  },
  startle: {
    blend: 0.1,
    pose(t, b) {
      const pose = standing(b);
      // A jolt: stiff legs, the head up, the tail out.
      pose.y = 0.02 * b.hips.y * Math.exp(-6 * t);
      pose.shoulders = 1.01 * b.stand.shoulders;
      pose.neckPitch = -0.25;
      pose.headPitch = -0.16;
      pose.pitch = -0.05;
      pose.tailLift = 0.4;
      pose.tailWag = 0;
      pose.look = 0;
      return pose;
    },
  },
  run: {
    blend: 0.3,
    pose(_, b) {
      const pose = striding(b);
      // A little lower, for spring in the legs, and stretched out ahead.
      pose.hips *= 0.96;
      pose.shoulders *= 0.96;
      pose.neckPitch = 0.14;
      pose.headPitch = -0.06;
      pose.tailLift = 0.3;
      pose.tailWag = 0.22;
      pose.tailRate = 1 / b.trot.cycle;
      pose.look = 0.6;
      return pose;
    },
  },
  carry: {
    blend: 0.3,
    pose(_, b) {
      const pose = striding(b);
      pose.neckPitch = -0.2;
      pose.headPitch = -0.02;
      pose.tailLift = 0.25;
      pose.tailWag = 0.32;
      pose.tailRate = 1.8;
      pose.look = 0;
      return pose;
    },
  },
  catch: {
    blend: 0.25,
    pose(t, b) {
      const pose = standing(b);
      const snap = t < CATCH.peak ? smooth(clamp((t - CATCH.snap) / (CATCH.peak - CATCH.snap), 0, 1)) : 1 - smooth(clamp((t - CATCH.peak) / (CATCH.end - CATCH.peak), 0, 1));
      // Gathered back on its hind legs while it waits, and then up and at it.
      const ready = smooth(clamp(t / 0.3, 0, 1)) * (1 - smooth(clamp((t - CATCH.snap) / 0.12, 0, 1)));
      const h = b.hips.y;
      pose.hips = b.stand.hips - (0.09 * ready + 0.05 * snap) * h;
      pose.shoulders = b.stand.shoulders - 0.04 * ready * h + 0.14 * snap * h;
      pose.z = (-0.08 * ready + 0.09 * snap) * h;
      pose.neckPitch = -0.08 * ready - 0.36 * snap;
      pose.headPitch = -0.14 * ready - 0.4 * snap;
      pose.lift = 0.17 * snap;
      pose.chestPitch = -0.08 * snap;
      pose.tailLift = 0.15;
      pose.tailWag = 0.1 + 0.35 * snap;
      pose.tailRate = 2;
      pose.look = 1 - 0.6 * snap;
      return pose;
    },
  },
  chew: {
    blend: 0.28,
    pose(t, b) {
      const pose = standing(b);
      // The mouth has no bones: it is all in quick small nods of a low head.
      const nod = wave(t, CHEW.nod);
      breathe(pose, t);
      pose.shoulders = (0.88 + 0.012 * nod) * b.stand.shoulders;
      pose.neckPitch = 0.7 + 0.08 * nod;
      pose.headPitch = 0.24 + 0.17 * nod;
      pose.headRoll = 0.09 * wave(t, 2.6 * CHEW.nod);
      pose.y += 0.006 * nod;
      pose.tailWag = 0.55;
      pose.tailRate = 2.3;
      pose.tailLift = 0.08;
      pose.hipSway = 0.07;
      pose.look = 0.15;
      return pose;
    },
  },
  pickup: {
    blend: 0.22,
    pose: (t, b) => dipped(b, dip(t)),
  },
  drop: {
    blend: 0.22,
    pose(t, b) {
      const pose = dipped(b, dip(t));
      pose.look = smooth(clamp((t - PICK.down - PICK.hold) / PICK.rise, 0, 1));
      return pose;
    },
  },
};
