import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DogRig } from '../../pet/Pet3DCanvas';
import { createRoomPlay } from './roomPlay';

const made = vi.hoisted(() => [] as { kind: string; finished: boolean; phase?: string; cancel: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }[]);
vi.mock('@tarry/pet/dog3d', () => {
  const sequence = (kind: string) => () => {
    const s = { kind, object: {}, finished: false, update: vi.fn(), cancel: vi.fn(), dispose: vi.fn() };
    made.push(s);
    return s;
  };
  return { createTreatToss: sequence('toss'), createFetch: sequence('fetch') };
});

function setup() {
  const scene = { add: vi.fn(), remove: vi.fn() };
  const vector = { x: 0, y: 0, z: 0 };
  const rig = {
    scene,
    dog: { root: { position: { ...vector }, scale: { x: 1 } }, size: { length: 2.6, height: 2 }, groundReach: 1 },
    view: { unit: 60, middle: 1, owner: { x: 0, y: 2, z: 10 } },
    atDepth: () => ({ x: -4, y: 0, z: 0 }),
  } as unknown as DogRig;
  const events = vi.fn();
  return { scene, events, play: createRoomPlay(rig, events) };
}
const finish = () => {
  made.at(-1)!.finished = true;
};

beforeEach(() => void (made.length = 0));

describe('play in the room', () => {
  it('does nothing on its own', () => {
    const { play, events } = setup();
    expect(play.update(0.1)).toBe(false);
    expect(events).not.toHaveBeenCalled();
  });

  it('tells of a treat once it is eaten, and takes it away', () => {
    const { play, scene, events } = setup();
    expect(play.toss()).toBe(true);
    expect(play.update(0.1)).toBe(true);
    expect(events).not.toHaveBeenCalled();
    finish();
    play.update(0.1);
    expect(events.mock.calls).toEqual([['fed']]);
    expect(scene.remove).toHaveBeenCalledTimes(1);
    expect(made[0]!.dispose).toHaveBeenCalled();
    expect(play.update(0.1)).toBe(false);
  });

  it('tells of a fetch once, and leaves the boomerang lying until the next throw', () => {
    const { play, scene, events } = setup();
    expect(play.throwBoomerang()).toBe(true);
    finish();
    play.update(0.1);
    play.update(0.1);
    expect(events.mock.calls).toEqual([['fetched']]);
    expect(scene.remove).not.toHaveBeenCalled();
    expect(play.throwBoomerang()).toBe(true);
    expect(scene.remove).toHaveBeenCalledTimes(1);
    expect(made[0]!.dispose).toHaveBeenCalled();
  });

  it('does one thing at a time', () => {
    const { play } = setup();
    play.toss();
    expect(play.toss()).toBe(false);
    expect(play.throwBoomerang()).toBe(false);
    expect(made).toHaveLength(1);
  });

  it('gives up without counting anything', () => {
    const { play, scene, events } = setup();
    play.throwBoomerang();
    play.cancel();
    expect(made[0]!.cancel).toHaveBeenCalled();
    expect(made[0]!.dispose).toHaveBeenCalled();
    expect(scene.remove).toHaveBeenCalledTimes(1);
    expect(events).not.toHaveBeenCalled();
    expect(play.update(0.1)).toBe(false);
    expect(play.toss()).toBe(true);
  });
});
