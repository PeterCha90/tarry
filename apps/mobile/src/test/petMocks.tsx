/**
 * For the puppy's tests: no GL and no rig, but the real play logic (`createDogPlay`) over a fake dog, with the
 * shared sequences replaced by ones a test can finish by hand.
 */
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import * as THREE from 'three';
import type { DogPlay, PlayEvent } from '@/features/pet/dogPlay';

export interface FakeSequence {
  object: THREE.Group;
  phase: string;
  finished: boolean;
  update: jest.Mock;
  cancel: jest.Mock;
  dispose: jest.Mock;
  finish(): void;
  /** What it was made with. */
  options: any;
}

export const fakes = {
  tosses: [] as FakeSequence[],
  fetches: [] as FakeSequence[],
  /** Set before rendering: the dog is still loading, until `view.attach()`. */
  loading: false,
  /** The drawing on screen. */
  view: null as null | {
    play: DogPlay;
    dog: ReturnType<typeof fakeDog>;
    move(at: number): void;
    frames(seconds: number): Promise<void>;
    /** The first frame is drawn. */
    attach(): Promise<void>;
    /** Drawing failed: the view takes the play actions back. */
    fail(): Promise<void>;
  },
  reset() {
    this.tosses.length = 0;
    this.fetches.length = 0;
    this.view = null;
    this.loading = false;
  },
};

function sequence(options: unknown): FakeSequence {
  // as the real ones: it ends inside its own update
  let ending = false;
  const made: FakeSequence = {
    object: new THREE.Group(),
    phase: 'flying',
    finished: false,
    update: jest.fn(() => {
      if (!ending) return;
      made.phase = 'done';
      made.finished = true;
    }),
    cancel: jest.fn(() => {
      made.phase = 'cancelled';
      made.finished = true;
    }),
    dispose: jest.fn(),
    finish() {
      ending = true;
    },
    options,
  };
  return made;
}

/** Stands in for `@tarry/pet/dog3d`; `flingThrow` stays the real one. */
export function fakeDog3D(real: Record<string, unknown>) {
  return {
    ...real,
    createTreatToss: jest.fn((_dog: unknown, options: unknown) => {
      const made = sequence(options);
      // as the real one: in the air from `ready` on, until a test moves it to `chewing`
      made.phase = 'ready';
      fakes.tosses.push(made);
      return made;
    }),
    createFetch: jest.fn((_dog: unknown, options: unknown) => {
      const made = sequence(options);
      fakes.fetches.push(made);
      return made;
    }),
    createBoomerangMesh: () => ({ object: new THREE.Group(), middle: new THREE.Vector3(), halfThickness: 0.02, span: 0.7 }),
    disposeProp: jest.fn(),
  };
}

export function fakeDog() {
  const dog = {
    root: new THREE.Group(),
    size: { length: 2.4, height: 1.8 },
    walkSpeed: 1,
    runSpeed: 2,
    groundReach: 1,
    groundSpeed: 0,
    travelDirection: 0,
    heading: 0,
    action: 'idle',
    setAction: jest.fn((name: string) => void (dog.action = name)),
    setHeading: jest.fn((radians: number) => void (dog.heading = radians)),
    face: jest.fn((radians: number) => void (dog.heading = radians)),
    setTravel: jest.fn((speed: number | null) => void (dog.groundSpeed = speed ?? 0, (dog.travelDirection = dog.heading))),
    lookAt: jest.fn(),
    update: jest.fn(),
  };
  return dog;
}

interface Props {
  command: string;
  onMove?: (at: number) => void;
  onPlay?: (play: DogPlay | null) => void;
  onPlayEvent?: (event: PlayEvent) => void;
}

export function FakePet3DGLView({ command, onMove, onPlay, onPlayEvent }: Props) {
  const { createDogPlay } = jest.requireActual<typeof import('@/features/pet/dogPlay')>('@/features/pet/dogPlay');
  const happened = useRef(onPlayEvent);
  const wanted = useRef(command);
  const moved = useRef(onMove);
  useEffect(() => {
    happened.current = onPlayEvent;
    wanted.current = command;
    moved.current = onMove;
  });
  const [made] = useState(() => {
    const dog = fakeDog();
    const camera = new THREE.PerspectiveCamera(4, 4, 1, 100);
    camera.position.set(0, 1, 30);
    const play = createDogPlay({
      dog: dog as never,
      scene: new THREE.Scene(),
      camera,
      reach: 3,
      base: { width: 400, height: 88 },
      onEvent: (event) => happened.current?.(event),
    });
    return { dog, play };
  });
  useEffect(() => {
    fakes.view = {
      ...made,
      move: (at) => moved.current?.(at),
      attach: () => act(async () => onPlay?.(made.play)),
      fail: () =>
        act(async () => {
          made.play.dispose();
          onPlay?.(null);
        }),
      frames: (seconds) =>
        act(async () => {
          for (let i = 0; i < Math.round(seconds * 10); i++) made.play.update(0.1, { width: 400, height: 380 }, wanted.current as never);
        }),
    };
    if (!fakes.loading) onPlay?.(made.play);
    return () => {
      made.play.dispose();
      onPlay?.(null);
    };
  }, [made, onPlay]);
  return <Text>{`the 3D puppy ${command}`}</Text>;
}

/** A finger on the dog, as `Pressable` hears it. */
const touch = (pageX: number, pageY: number) => ({
  nativeEvent: { pageX, pageY, locationX: 0, locationY: 0, timestamp: 0, touches: [{ pageX, pageY }], changedTouches: [{ pageX, pageY }] },
  currentTarget: { measure: (done: (...at: number[]) => void) => done(0, 0, 400, 400, 0, 0) },
  persist: () => undefined,
});
export const finger = {
  down: (testID: string) => fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'responderGrant', touch(100, 100)),
  move: (testID: string, by: number) => fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'responderMove', touch(100 + by, 100)),
  /** The release and the touch's end come from one native event, in one go. */
  up: async (testID: string) => {
    await fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'responderRelease', touch(100, 100));
    await fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'touchEnd', touch(100, 100));
  },
};
