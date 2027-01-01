import { describe, expect, it } from 'vitest';
import { actionOf, alert, arrive, letGo, pickUp, poke, startMind, stepMind, TIMES, type Mind, type Mood } from './mind';

const half = () => 0.5;
/** Steps on for `seconds`, and lists every mood it goes through with the time it began. */
function live(m: Mind, seconds: number, rand = half) {
  const moods: [Mood, number][] = [[m.mood, 0]];
  const actions = new Set<string>();
  for (let t = 0; t < seconds; t += 0.1) {
    m = stepMind(m, 0.1, true, rand);
    if (m.mood !== moods.at(-1)![0]) moods.push([m.mood, t]);
    actions.add(actionOf(m));
  }
  return { m, moods, actions };
}

describe('a dog nobody minds', () => {
  it('walks and rests, then begs, then sulks for good, all within two minutes', () => {
    const { moods } = live(startMind(half), 600);
    expect(moods.map(([mood]) => mood)).toEqual(['walking', 'resting', 'walking', 'resting', 'begging', 'sulking']);
    expect(moods.at(-1)![1]).toBeLessThan(110);
  });

  it('pants, wags and spins in its rests', () => {
    let seed = 1;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const actions = new Set<string>();
    for (let i = 0; i < 20; i++) for (const a of live(startMind(rand, 'resting'), 12, rand).actions) actions.add(a);
    expect([...actions].sort()).toEqual(['happy', 'idle', 'pant', 'spin']);
  });

  it('does not count the time until it stands in front of the owner', () => {
    const m = { ...startMind(half), mood: 'begging' as const, left: TIMES.beg };
    expect(stepMind(m, 5, false, half).left).toBe(TIMES.beg);
  });
});

describe('the owner', () => {
  const sulking = live(startMind(half), 200).m;

  it('brings it back from sulking with one click, happy and as if it was never ignored', () => {
    expect(actionOf(sulking)).toBe('sulk');
    const happy = poke(sulking, half);
    expect(actionOf(happy)).toBe('happy');
    expect(happy.ignored).toBe(0);
    expect(live(happy, TIMES.happy + 1).moods.map(([mood]) => mood)).toEqual(['happy', 'resting']);
  });

  it('carries it, and it goes on from where it is put', () => {
    const held = pickUp(sulking, half);
    expect(live(held, 100).moods).toHaveLength(1);
    expect(letGo(held, half)).toMatchObject({ mood: 'resting', ignored: 0 });
    expect(letGo(sulking, half)).toBe(sulking);
  });
});

describe('on top of a window', () => {
  it('wants to jump down after a while, and only where it can', () => {
    let m = startMind(half);
    for (let t = 0; t < TIMES.begAfter - 1; t += 0.1) m = stepMind(m, 0.1, true, half, false);
    expect(m.mood).not.toBe('leaving');
    m = startMind(half);
    let t = 0;
    for (; m.mood !== 'leaving' && t < 60; t += 0.1) m = stepMind(m, 0.1, true, half, true);
    expect(t).toBeGreaterThanOrEqual(TIMES.hopDown.min);
    expect(t).toBeLessThanOrEqual(TIMES.hopDown.max + 5);
    // The end it was going to is not free any more.
    expect(stepMind(m, 0.1, true, half, false).mood).toBe('walking');
    expect(arrive(m, half)).toMatchObject({ mood: 'walking', hopIn: 30 });
  });
});

describe('a notification', () => {
  it('makes it sit and bark, then it goes back to what it did', () => {
    const called = alert(startMind(half), half);
    expect(actionOf(called)).toBe('speak');
    expect(live(called, TIMES.alert + 1).moods.map(([mood]) => mood)).toEqual(['alert', 'walking']);
    const sulks = alert(alert({ ...startMind(half), mood: 'sulking', ignored: 500 }, half), half);
    expect(live(sulks, TIMES.alert + 1).m).toMatchObject({ mood: 'sulking' });
  });

  it('waits until the dog is back on the ground', () => {
    const held = alert(pickUp(startMind(half), half), half);
    expect(held.mood).toBe('held');
    expect(letGo(held, half)).toMatchObject({ mood: 'alert', called: false, before: 'resting' });
  });
});
