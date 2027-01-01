/**
 * The care rules of the puppy home, pure so that they can move to shared code later
 * (docs/superpowers/specs/2027-01-01-puppy-raising-design.md).
 */
export interface PetHome {
  /** 0 to 100. */
  fullness: number;
  /** 0 to 100. */
  mood: number;
  treats: number;
  careDays: number;
  /** Today's two kinds of care. */
  fed: boolean;
  played: boolean;
  /** The local date (`YYYY-MM-DD`) `fed` and `played` are about; empty before the first. */
  day: string;
}

export const START: PetHome = { fullness: 60, mood: 50, treats: 3, careDays: 0, fed: false, played: false, day: '' };

const TREAT = { fullness: 10, mood: 15 };
const PLAY_MOOD = 40;

const up = (value: number, by: number) => Math.min(100, value + by);

/** A date as the device's calendar names it. The clock is the caller's. */
export function localDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The home as it stands on `today`: on another day than before, nothing has been done yet. */
export function onDay(home: PetHome, today: string): PetHome {
  return home.day === today ? home : { ...home, day: today, fed: false, played: false };
}

/** A day with both kinds of care is one care day, counted when the second one is done. */
function counted(before: PetHome, after: PetHome): PetHome {
  const cared = (home: PetHome) => home.fed && home.played;
  return !cared(before) && cared(after) ? { ...after, careDays: after.careDays + 1 } : after;
}

/** Once a day. */
export function feed(home: PetHome): PetHome {
  return home.fed ? home : counted(home, { ...home, fullness: 100, fed: true });
}

/** Uses one treat; no treat, no change. */
export function giveTreat(home: PetHome): PetHome {
  if (home.treats <= 0) return home;
  return { ...home, treats: home.treats - 1, fullness: up(home.fullness, TREAT.fullness), mood: up(home.mood, TREAT.mood) };
}

/** What "Feed" spends: today's meal while it is due, then a treat; null when there is nothing to give. */
export function feedChoice(home: PetHome): 'meal' | 'treat' | null {
  if (!home.fed) return 'meal';
  return home.treats > 0 ? 'treat' : null;
}

export function play(home: PetHome): PetHome {
  return counted(home, { ...home, mood: up(home.mood, PLAY_MOOD), played: true });
}
