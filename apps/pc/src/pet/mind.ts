/**
 * What the dog is up to, by rule: it walks, rests in front of the owner, begs when nobody minds it, and sulks when
 * that does not help either. What the owner does comes in as the functions at the end. No DOM and no drawing here.
 */
import type { ActionName } from '@tarry/pet/dog3d';

/**
 * All the timings, in seconds. They are short, so that the whole chain is over in about a minute and a half in the
 * development window. The times meant for real use are beside them.
 */
export const TIMES = {
  /** One walk. Real: 60 to 180. */
  walk: { min: 10, max: 15 },
  /** One rest in front of the owner. Real: 180 to 480. */
  rest: { min: 13, max: 18 },
  /** Between two small things it does in a rest. Real: 20 to 60. */
  still: { min: 1.5, max: 3 },
  /** From the last time the owner touched it until it begs. Real: 1200 (20 minutes). */
  begAfter: 50,
  /** How long it begs before it gives up and sulks. Real: 180. */
  beg: 18,
  /** Joy about a click. Real: the same. */
  happy: 4,
  /** Sitting and barking for a notification, three rounds of two barks. Real: the same. */
  alert: 7,
  /** On top of a window: from getting there, or staying again, until it wants to jump down. Real: 300 to 900. */
  hopDown: { min: 22, max: 38 },
};

export type Mood = 'walking' | 'resting' | 'happy' | 'begging' | 'sulking' | 'alert' | 'held' | 'leaving';

/** Small things it does in a rest: how long, and how often against the others. */
const ANTICS: { action: ActionName; seconds: number; weight: number }[] = [
  { action: 'pant', seconds: 4, weight: 5 },
  { action: 'happy', seconds: 2.4, weight: 3 },
  { action: 'spin', seconds: 3.6, weight: 2 },
];

export interface Mind {
  mood: Mood;
  /** Seconds left of this mood. Sulking and being held have no end of their own. */
  left: number;
  /** Seconds since the owner last touched it. */
  ignored: number;
  /** In a rest: what it does, and for how long still. */
  antic: ActionName;
  anticLeft: number;
  /** Seconds on a window until it wants to jump down. */
  hopIn: number;
  /** What an alert came in between of. */
  before: Mood;
  /** A notification that came while it was carried. */
  called: boolean;
}

type Rand = () => number;
const between = ({ min, max }: { min: number; max: number }, rand: Rand) => min + (max - min) * rand();

const LENGTH: Record<Mood, (rand: Rand) => number> = {
  walking: (rand) => between(TIMES.walk, rand),
  resting: (rand) => between(TIMES.rest, rand),
  happy: () => TIMES.happy,
  begging: () => TIMES.beg,
  alert: () => TIMES.alert,
  sulking: () => Infinity,
  held: () => Infinity,
  leaving: () => Infinity,
};

function enter(m: Mind, mood: Mood, rand: Rand): Mind {
  return { ...m, mood, left: LENGTH[mood](rand), antic: 'idle', anticLeft: between(TIMES.still, rand) };
}

export function startMind(rand: Rand, mood: Mood = 'walking'): Mind {
  return enter({ mood, left: 0, ignored: 0, antic: 'idle', anticLeft: 0, hopIn: between(TIMES.hopDown, rand), before: 'walking', called: false }, mood, rand);
}

function nextAntic(m: Mind, rand: Rand): Pick<Mind, 'antic' | 'anticLeft'> {
  if (m.antic !== 'idle') return { antic: 'idle', anticLeft: between(TIMES.still, rand) };
  let at = rand() * ANTICS.reduce((sum, { weight }) => sum + weight, 0);
  const { action, seconds } = ANTICS.find(({ weight }) => (at -= weight) < 0) ?? ANTICS[0]!;
  return { antic: action, anticLeft: seconds };
}

/**
 * `there` is false while the dog is still on its way to where the mood wants it: stopping and turning to the owner.
 * `canHop` says that it stands on a window with a free end to jump from.
 */
export function stepMind(m: Mind, dt: number, there: boolean, rand: Rand, canHop = false): Mind {
  if (m.mood === 'held') return m;
  const s = { ...m, ignored: m.ignored + dt };
  if ((s.mood === 'walking' || s.mood === 'resting') && s.ignored >= TIMES.begAfter) return enter(s, 'begging', rand);
  if (canHop) s.hopIn -= dt;
  if (s.mood === 'leaving') return canHop ? s : enter(s, 'walking', rand);
  if (canHop && s.hopIn <= 0 && (s.mood === 'walking' || (s.mood === 'resting' && s.antic === 'idle'))) return enter(s, 'leaving', rand);
  if (!there && s.mood !== 'walking') return s;
  s.left -= dt;
  if (s.left <= 0) {
    if (s.mood === 'walking') return enter(s, 'resting', rand);
    if (s.mood === 'resting') return enter(s, 'walking', rand);
    if (s.mood === 'begging') return enter(s, 'sulking', rand);
    return enter(s, s.mood === 'alert' ? s.before : 'resting', rand);
  }
  if (s.mood === 'resting') {
    s.anticLeft -= dt;
    if (s.anticLeft <= 0) Object.assign(s, nextAntic(s, rand));
  }
  return s;
}

/** What it does once it stands in front of the owner. */
export function actionOf({ mood, antic }: Mind): ActionName {
  switch (mood) {
    case 'happy':
      return 'happy';
    case 'begging':
      return 'beg';
    case 'sulking':
      return 'sulk';
    case 'alert':
      return 'speak';
    case 'held':
      return 'held';
    default:
      return antic;
  }
}

const touched = (m: Mind): Mind => ({ ...m, ignored: 0 });

/** A click on the dog. It brings it back from anything. */
export const poke = (m: Mind, rand: Rand): Mind => (m.mood === 'held' ? m : enter(touched(m), 'happy', rand));
export const pickUp = (m: Mind, rand: Rand): Mind => enter(touched(m), 'held', rand);
/** Let go, it rests where it comes down, and goes on from there. */
export function letGo(m: Mind, rand: Rand): Mind {
  if (m.mood !== 'held') return m;
  const rested = arrive(enter({ ...touched(m), called: false }, 'resting', rand), rand);
  return m.called ? alert(rested, rand) : rested;
}
/** It came down somewhere else, by itself or not. */
export const arrive = (m: Mind, rand: Rand): Mind => ({
  ...(m.mood === 'leaving' ? enter(m, 'walking', rand) : m),
  hopIn: between(TIMES.hopDown, rand),
});
/** A notification. It is not the owner, so a dog that sulked sulks again afterwards. */
export function alert(m: Mind, rand: Rand): Mind {
  if (m.mood === 'held') return { ...m, called: true };
  const before = m.mood === 'alert' ? m.before : m.mood === 'happy' ? 'resting' : m.mood === 'leaving' ? 'walking' : m.mood;
  return { ...enter(m, 'alert', rand), before };
}
