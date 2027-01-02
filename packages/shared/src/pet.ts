/**
 * The care rules of the puppy, pure and shared by both apps
 * (docs/superpowers/specs/2027-01-02-puppy-product-and-shop-design.md). The clock is the
 * caller's, and days are the ones the device's calendar names.
 */
export const PET_PRESET_ID = 'dog-03';
/** Care days until the puppy is grown. */
export const PET_ADULT_DAYS = 180;
export const PET_DAILY_TREATS = 3;

export type PetAction = 'feed' | 'treat' | 'play';

/** What is kept about one puppy. Days are `YYYY-MM-DD`. */
export interface PetRecord {
  presetId: string;
  bornOn: string;
  careDays: number;
  /** The last day counted as a care day. */
  lastCareDay: string | null;
  fedOn: string | null;
  playedOn: string | null;
  /** 0 to 100 as they were at `stateAt` (ISO). */
  fullness: number;
  mood: number;
  stateAt: string;
  /** Left on `treatsOn`; any other day starts full again. */
  treats: number;
  treatsOn: string | null;
}

/** The puppy as it stands at one moment. */
export interface PetView {
  fullness: number;
  mood: number;
  treats: number;
  careDays: number;
  /** Today's two kinds of care. */
  fed: boolean;
  played: boolean;
  /** 0 to 1. */
  growth: number;
  /** Size against the grown dog. */
  scale: number;
}

const START = { fullness: 60, mood: 50 };
const TREAT = { fullness: 10, mood: 15 };
const PLAY_MOOD = 40;
/** Hours for a full value to run out. */
const EMPTY_AFTER = { fullness: 24, mood: 48 };
const HOUR_MS = 3_600_000;
const BABY_SCALE = 0.6;

const up = (value: number, by: number) => Math.min(100, value + by);

/** A date as the device's calendar names it. */
export function localDay(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

export function newPet(presetId: string, now: Date): PetRecord {
  return {
    presetId,
    bornOn: localDay(now),
    careDays: 0,
    lastCareDay: null,
    fedOn: null,
    playedOn: null,
    ...START,
    stateAt: now.toISOString(),
    treats: PET_DAILY_TREATS,
    treatsOn: null,
  };
}

/** A stored value back within 0 to 100, or the starting one when it is no number at all. */
const stored = (value: number, start: number) =>
  typeof value === 'number' && !Number.isNaN(value) ? Math.min(100, Math.max(0, value)) : start;

/** Fullness, mood and treats at `now`, not rounded. A clock set back takes nothing off and gives nothing back. */
function current(record: PetRecord, now: Date) {
  // a `stateAt` that cannot be read counts as no time passed
  const elapsed = (now.getTime() - Date.parse(record.stateAt)) / HOUR_MS;
  const hours = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  const left = (value: number, emptyAfter: number) => Math.max(0, value - (100 * hours) / emptyAfter);
  return {
    fullness: left(stored(record.fullness, START.fullness), EMPTY_AFTER.fullness),
    mood: left(stored(record.mood, START.mood), EMPTY_AFTER.mood),
    treats: record.treatsOn === localDay(now) ? record.treats : PET_DAILY_TREATS,
  };
}

export function growthScale(growth: number): number {
  return BABY_SCALE + (1 - BABY_SCALE) * Math.min(1, Math.max(0, growth));
}

export function petView(record: PetRecord, now: Date): PetView {
  const today = localDay(now);
  const { fullness, mood, treats } = current(record, now);
  const growth = Math.min(1, record.careDays / PET_ADULT_DAYS);
  return {
    fullness: Math.round(fullness),
    mood: Math.round(mood),
    treats,
    careDays: record.careDays,
    fed: record.fedOn === today,
    played: record.playedOn === today,
    growth,
    scale: growthScale(growth),
  };
}

/**
 * A day with both kinds of care is one care day, counted when the second one is done. Only a day later than the last
 * one counts, so a date that goes back and forth cannot count one day twice (as `pet_care` does on the server).
 */
function counted(record: PetRecord, today: string): PetRecord {
  const notLater = record.lastCareDay !== null && today <= record.lastCareDay;
  if (notLater || record.fedOn !== today || record.playedOn !== today) return record;
  return { ...record, careDays: record.careDays + 1, lastCareDay: today };
}

/** The record after one act of care, or the same object when there is nothing to give. */
export function applyCare(record: PetRecord, action: PetAction, now: Date): PetRecord {
  const today = localDay(now);
  const { fullness, mood, treats } = current(record, now);
  const next: PetRecord = { ...record, fullness, mood, stateAt: now.toISOString(), treats, treatsOn: today };
  switch (action) {
    case 'feed':
      // Once a day.
      return record.fedOn === today ? record : counted({ ...next, fullness: 100, fedOn: today }, today);
    case 'treat':
      return treats > 0
        ? { ...next, treats: treats - 1, fullness: up(fullness, TREAT.fullness), mood: up(mood, TREAT.mood) }
        : record;
    case 'play':
      return counted({ ...next, mood: up(mood, PLAY_MOOD), playedOn: today }, today);
  }
}

/** What "Feed" spends: today's meal while it is due, then a treat; null when there is nothing to give. */
export function feedChoice(view: PetView): 'feed' | 'treat' | null {
  if (!view.fed) return 'feed';
  return view.treats > 0 ? 'treat' : null;
}
