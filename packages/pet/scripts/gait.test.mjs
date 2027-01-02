import { describe, expect, it } from 'vitest';
import { gaitTracks } from './gait.mjs';

// A body at (0, 100) with one leg: knee forward, ankle back, paw flat on the ground.
const points = [[0, 100], [15, 60], [-10, 30], [-5, 8], [10, 0]];
const names = ['thigh', 'shin', 'foot', 'paw'];
const rest = new Map([['hip', { x: 0, y: 100, rotation: 0, length: 0 }]]);
const parents = new Map();
names.forEach((name, i) => {
  const [[x, y], [toX, toY]] = [points[i], points[i + 1]];
  rest.set(name, { x, y, rotation: (Math.atan2(toY - y, toX - x) * 180) / Math.PI, length: Math.hypot(toX - x, toY - y) });
  parents.set(name, i ? names[i - 1] : 'hip');
});
const walk = (leg) => ({
  speed: 60,
  stance: 0.6,
  sway: [],
  legs: {
    near: { bones: names, phase: 0, bend: 'forward', landing: 25, lift: 8, foot: [[0, 5], [0.5, -20]], paw: [[0, 0], [0.7, -20]], ...leg },
  },
});

describe('gaitTracks', () => {
  it('gives every joint of a leg keys over the whole cycle', () => {
    const tracks = gaitTracks(walk(), 1, rest, parents);
    expect(tracks.map(({ bone }) => bone)).toEqual(names);
    for (const { keys } of tracks) {
      expect([keys[0][0], keys.at(-1)[0]]).toEqual([0, 1]);
      expect(keys.every(([, value]) => Number.isFinite(value))).toBe(true);
    }
  });

  it.each([{ landing: 600 }, { landing: -600 }, { landing: NaN }, { lift: 400 }])('fails when the foot is out of reach: %j', (leg) => {
    expect(() => gaitTracks(walk(leg), 1, rest, parents)).toThrow(/leg near cannot reach its foot/);
  });
});
