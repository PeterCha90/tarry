import { describe, expect, it } from 'vitest';
import { FAR, startAttention, startTurned, stepAttention, stepTurned, STILL_AFTER_SECONDS, TURN_AFTER_SECONDS, type Attention } from './attention';

const half = () => 0.5;
const moving = { distance: 600, moved: true };
const resting = { distance: 600, moved: false };
function look(s: Attention, seconds: number, now: Parameters<typeof stepAttention>[2], rand = half) {
  const seen = new Set<string>();
  for (let t = 0; t < seconds; t += 0.05) seen.add((s = stepAttention(s, 0.05, now, rand)).gaze);
  return { s, seen };
}

describe('stepAttention', () => {
  it('follows a moving pointer at once, far outside the window, standing and walking', () => {
    for (const walking of [true, false]) expect(stepAttention(startAttention(), 0.016, { walking, pointer: moving }, half).gaze).toBe('pointer');
  });

  it('goes back to the owner when the pointer has been still for a while', () => {
    const { s } = look(startAttention(), 1, { walking: false, pointer: moving });
    const early = look(s, STILL_AFTER_SECONDS - 0.5, { walking: false, pointer: resting });
    expect([...early.seen]).toEqual(['pointer']);
    expect(look(early.s, 1, { walking: false, pointer: resting }).s.gaze).toBe('owner');
    expect(STILL_AFTER_SECONDS).toBeGreaterThanOrEqual(5);
    expect(STILL_AFTER_SECONDS).toBeLessThanOrEqual(8);
  });

  it('does not mind a pointer that is far away, and does not flicker at the border', () => {
    const at = (distance: number) => ({ walking: false, pointer: { distance, moved: true } });
    const near = stepAttention(startAttention(), 0.1, at(FAR.enter - 1), half);
    expect(near.gaze).toBe('pointer');
    expect(stepAttention(near, 0.1, at(FAR.enter + 50), half).gaze).toBe('pointer');
    const far = stepAttention(near, 0.1, at(FAR.leave + 1), half);
    expect(far.gaze).toBe('owner');
    expect(stepAttention(far, 0.1, at(FAR.enter + 50), half).gaze).toBe('owner');
  });

  it('without a pointer looks at the owner most of the time it stands, and glances at them on a walk', () => {
    for (const walking of [true, false]) expect([...look(startAttention(), 30, { walking, pointer: null }).seen].sort()).toEqual(['free', 'owner']);
  });
});

describe('stepTurned', () => {
  it('turns the body only when the neck has been at its limit for a moment, and back afterwards', () => {
    let s = startTurned();
    for (let t = 0; t < 3; t += 0.1) s = stepTurned(s, 0.1, 0.8, 0.3);
    expect(s.heading).toBeNull();
    for (let t = 0; t < TURN_AFTER_SECONDS - 0.15; t += 0.1) s = stepTurned(s, 0.1, -1.4, 0.3);
    expect(s.heading).toBeNull();
    for (let t = 0; t < 0.3; t += 0.1) s = stepTurned(s, 0.1, -1.4, 0.3);
    expect(s.heading).toBeCloseTo(-0.98);
    expect(stepTurned(s, 0.1, -1.2, 0.3).heading).toBe(s.heading);
    expect(stepTurned(s, 0.1, null, 0.3).heading).toBeNull();
  });
});
