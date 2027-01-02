import { describe, expect, it } from 'vitest';
import {
  PET_ADULT_DAYS,
  PET_DAILY_TREATS,
  PET_PRESET_ID,
  applyCare,
  feedChoice,
  growthScale,
  localDay,
  newPet,
  petView,
  type PetRecord,
} from './pet.js';

const at = (d: string) => new Date(`${d}:00`); // local time, e.g. at('2027-01-10T09:00')
const born = newPet(PET_PRESET_ID, at('2027-01-10T09:00'));

describe('the care rules', () => {
  it('starts as the design says', () => {
    expect(petView(born, at('2027-01-10T09:00'))).toEqual({ fullness: 60, mood: 50, treats: 3, careDays: 0, fed: false, played: false, growth: 0, scale: 0.6 });
  });

  it('a new record is the chosen dog, born today', () => {
    expect([PET_PRESET_ID, PET_ADULT_DAYS, PET_DAILY_TREATS]).toEqual(['dog-03', 180, 3]);
    expect(born).toMatchObject({ presetId: 'dog-03', bornOn: '2027-01-10', lastCareDay: null, fedOn: null, playedOn: null, treatsOn: null });
    expect(born.stateAt).toBe(at('2027-01-10T09:00').toISOString());
  });

  it('names a day as the device calendar does', () => {
    expect(localDay(at('2027-03-05T00:00'))).toBe('2027-03-05');
    expect(localDay(at('2027-12-31T23:59'))).toBe('2027-12-31');
  });

  it('a second meal on one day changes nothing and returns the same object', () => {
    const fed = applyCare(born, 'feed', at('2027-01-10T09:00'));
    expect(fed.fullness).toBe(100);
    expect(applyCare(fed, 'feed', at('2027-01-10T20:00'))).toBe(fed);
  });

  it('a treat and play add to what is left, and stop at 100', () => {
    const noon = at('2027-01-10T09:00');
    expect(petView(applyCare(born, 'treat', noon), noon)).toMatchObject({ fullness: 70, mood: 65, treats: 2 });
    expect(petView(applyCare(born, 'play', noon), noon)).toMatchObject({ mood: 90, played: true });
    expect(petView(applyCare(applyCare(born, 'play', noon), 'play', noon), noon).mood).toBe(100);
  });

  it('care starts from the values as they have run down', () => {
    const later = at('2027-01-10T21:00');
    const treated = applyCare({ ...born, fullness: 100, mood: 100 }, 'treat', later);
    expect(treated).toMatchObject({ fullness: 60, mood: 90, stateAt: later.toISOString() });
  });

  it('fullness is gone in 24 hours and mood in 48, never below 0', () => {
    const full = { ...born, fullness: 100, mood: 100 };
    expect(petView(full, at('2027-01-10T21:00'))).toMatchObject({ fullness: 50, mood: 75 });
    expect(petView(full, at('2027-01-20T09:00'))).toMatchObject({ fullness: 0, mood: 0 });
  });

  it('shows whole numbers', () => {
    const view = petView(born, at('2027-01-10T09:10'));
    expect(Number.isInteger(view.fullness) && Number.isInteger(view.mood)).toBe(true);
  });

  it('a clock set back does not raise the values', () => {
    expect(petView({ ...born, fullness: 40 }, at('2027-01-09T09:00')).fullness).toBe(40);
  });

  it('counts one care day, when the second kind of care is done, in either order', () => {
    const day = at('2027-01-10T09:00');
    for (const order of [['feed', 'play'], ['play', 'feed']] as const) {
      const first = applyCare(born, order[0], day);
      expect(first.careDays).toBe(0);
      const both = applyCare(first, order[1], day);
      expect(both).toMatchObject({ careDays: 1, lastCareDay: '2027-01-10' });
      expect(applyCare(both, 'play', day).careDays).toBe(1);
    }
  });

  it('a meal before midnight and play after it are not a care day', () => {
    const fed = applyCare(born, 'feed', at('2027-01-10T23:59'));
    expect(applyCare(fed, 'play', at('2027-01-11T00:01')).careDays).toBe(0);
  });

  it('treats run out, and are three again the next day', () => {
    let r = born;
    for (let i = 0; i < 3; i++) r = applyCare(r, 'treat', at('2027-01-10T09:00'));
    expect(applyCare(r, 'treat', at('2027-01-10T10:00'))).toBe(r);
    expect(petView(r, at('2027-01-11T09:00')).treats).toBe(3);
    expect(applyCare(r, 'treat', at('2027-01-11T09:00'))).toMatchObject({ treats: 2, treatsOn: '2027-01-11' });
  });

  it('feed gives the meal, then a treat, then nothing', () => {
    const v = petView(born, at('2027-01-10T09:00'));
    expect([feedChoice(v), feedChoice({ ...v, fed: true }), feedChoice({ ...v, fed: true, treats: 0 })]).toEqual(['feed', 'treat', null]);
  });

  it('is grown after 180 care days and stays that size', () => {
    expect(petView({ ...born, careDays: 90 }, at('2027-01-10T09:00')).scale).toBeCloseTo(0.8);
    expect(petView({ ...born, careDays: 400 }, at('2027-01-10T09:00')).scale).toBe(1);
    expect([growthScale(-1), growthScale(0), growthScale(1), growthScale(2)]).toEqual([0.6, 0.6, 1, 1]);
  });

  it('a date that goes back and forth never counts a day twice', () => {
    const care = (r: PetRecord, d: string) =>
      applyCare(applyCare(r, 'feed', at(`${d}T09:00`)), 'play', at(`${d}T09:00`));
    let r = born;
    for (const d of ['2027-01-10', '2027-01-11', '2027-01-10', '2027-01-11']) r = care(r, d);
    expect(r).toMatchObject({ careDays: 2, lastCareDay: '2027-01-11' });
  });

  it('a state time that cannot be read takes nothing off', () => {
    const bad = { ...born, stateAt: 'not a time' };
    expect(petView(bad, at('2027-01-10T09:00'))).toMatchObject({ fullness: 60, mood: 50 });
    const treated = applyCare(bad, 'treat', at('2027-01-10T09:00'));
    expect(treated).toMatchObject({ fullness: 70, mood: 65, stateAt: at('2027-01-10T09:00').toISOString() });
  });

  it('keeps stored values between 0 and 100', () => {
    const now = at('2027-01-10T09:00');
    expect(petView({ ...born, fullness: 150, mood: -5 }, now)).toMatchObject({ fullness: 100, mood: 0 });
    // 12 hours from a full stomach and mood, however high the stored number
    expect(petView({ ...born, fullness: 150, mood: 150 }, at('2027-01-10T21:00'))).toMatchObject({ fullness: 50, mood: 75 });
    expect(petView({ ...born, fullness: NaN, mood: NaN }, now)).toMatchObject({ fullness: 60, mood: 50 });
  });
});
