import { describe, expect, it } from 'vitest';
import { NEAR, startAttention, stepAttention, type Attention } from './attention';

const rand = () => 0.5;
const play = (s: Attention, seconds: number, walking: boolean, pointer: number | null = null) => {
  const gazes: string[] = [];
  for (let t = 0; t < seconds; t += 0.05) {
    s = stepAttention(s, 0.05, { walking, pointer }, rand);
    if (gazes.at(-1) !== s.gaze) gazes.push(s.gaze);
  }
  return { s, gazes };
};

describe('stepAttention', () => {
  it('glances at the owner now and then on a walk', () => {
    const { gazes } = play(startAttention(), 20, true);
    expect(gazes.slice(0, 4)).toEqual(['free', 'owner', 'free', 'owner']);
  });

  it('looks at the owner as soon as it stops', () => {
    expect(stepAttention(startAttention(), 0.01, { walking: false, pointer: null }, rand).gaze).toBe('owner');
  });

  it('follows a near pointer and lets go only when it is well away', () => {
    let { s } = play(startAttention(), 1, false, NEAR.enter + 10);
    expect(s.gaze).not.toBe('pointer');
    ({ s } = play(s, 0.1, false, NEAR.enter - 10));
    expect(s.gaze).toBe('pointer');
    ({ s } = play(s, 1, false, NEAR.enter + 10));
    expect(s.gaze).toBe('pointer');
    ({ s } = play(s, 0.1, false, NEAR.leave + 10));
    expect(s.gaze).toBe('owner');
  });
});
