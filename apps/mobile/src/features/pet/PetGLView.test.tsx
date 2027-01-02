import { act, render, screen } from '@testing-library/react-native';
import type { PetPlayer } from '@tarry/pet';
import { PetGLView } from './PetGLView';

// expo-gl is a stand-in: a host view that keeps `onContextCreate` so the test can hand it a fake context.
let mockCreateContext: (gl: unknown) => void = () => undefined;
jest.mock('expo-gl', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    GLView: ({ onContextCreate }: { onContextCreate: (gl: unknown) => void }) => {
      mockCreateContext = onContextCreate;
      return React.createElement(View);
    },
  };
});

const mockLoadPage = jest.fn(async () => ({ localUri: 'file:///puppy.png', width: 8, height: 8 }));
jest.mock('./assets', () => ({ loadAtlas: async () => 'atlas', loadPage: () => mockLoadPage() }));

const mockRenderer = {
  atlasTextures: jest.fn(() => () => null),
  begin: jest.fn(),
  drawSkeleton: jest.fn(),
  end: jest.fn(),
  dispose: jest.fn(),
};
jest.mock('@tarry/pet', () => ({
  parseAtlas: () => ({ pages: [{ name: 'puppy.png' }] }),
  WebGLRenderer: jest.fn(() => mockRenderer),
}));

let frames = new Map<number, (now: number) => void>();
let nextFrame = 0;

beforeEach(() => {
  jest.clearAllMocks();
  frames = new Map();
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((run) => {
    frames.set(++nextFrame, run);
    return nextFrame;
  });
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id as number));
});
afterEach(() => jest.restoreAllMocks());

/** Runs the frames asked for so far at time `now` (ms). */
const frame = (now: number) => {
  const due = [...frames.values()];
  frames.clear();
  due.forEach((run) => run(now));
};

const fakeGl = () => ({ drawingBufferWidth: 600, drawingBufferHeight: 600, viewport: jest.fn(), clearColor: jest.fn(), clear: jest.fn(), endFrameEXP: jest.fn(), flushEXP: jest.fn() });
const fakePlayer = () => ({ update: jest.fn(), scale: 1, skeleton: {}, pose: {} });
const asPlayer = (player: ReturnType<typeof fakePlayer>) => player as unknown as PetPlayer;

test('updates and draws the player every frame, and stops when the view goes away', async () => {
  const player = fakePlayer();
  const gl = fakeGl();
  const view = await render(<PetGLView player={asPlayer(player)} />);
  await act(async () => mockCreateContext(gl));

  frame(1000);
  frame(1016);
  frame(1048);
  expect(player.update.mock.calls.map(([dt]) => dt)).toEqual([0, 0.016, 0.032]);
  expect(mockRenderer.drawSkeleton).toHaveBeenCalledTimes(3);
  expect(gl.endFrameEXP).toHaveBeenCalledTimes(3);
  // each frame waits for the GL thread, so frames cannot pile up
  expect(gl.flushEXP).toHaveBeenCalledTimes(3);

  await view.unmount();
  frame(1064);
  expect(player.update).toHaveBeenCalledTimes(3);
  expect(frames.size).toBe(0);
  expect(mockRenderer.dispose).toHaveBeenCalled();
});

test('never starts when the view goes away before the picture arrives', async () => {
  const player = fakePlayer();
  const view = await render(<PetGLView player={asPlayer(player)} />);
  await act(async () => {
    mockCreateContext(fakeGl());
    await view.unmount();
  });
  expect(frames.size).toBe(0);
  expect(player.update).not.toHaveBeenCalled();
});

test('reports frames per second', async () => {
  const onFps = jest.fn();
  await render(<PetGLView player={asPlayer(fakePlayer())} onFps={onFps} />);
  await act(async () => mockCreateContext(fakeGl()));
  for (let i = 0; i <= 60; i++) frame(1000 + (i * 1000) / 60);
  expect(onFps).toHaveBeenCalledWith(60);
});

test('says so when the picture cannot be loaded', async () => {
  mockLoadPage.mockRejectedValueOnce(new Error('no picture'));
  await render(<PetGLView player={asPlayer(fakePlayer())} />);
  await act(async () => mockCreateContext(fakeGl()));
  expect(screen.getByText('no picture')).toBeOnTheScreen();
  expect(frames.size).toBe(0);
});
