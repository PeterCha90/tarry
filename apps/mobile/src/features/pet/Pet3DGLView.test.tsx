/** The real view, over a GL and a dog of cardboard. */
import { act, fireEvent, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { AppState, type AppStateStatus } from 'react-native';
import { appStateStore } from '@/state/app';
import { renderScreen } from '@/test/utils';
import { Pet3DGLView } from './Pet3DGLView';
import { PetHomeScreen } from './PetHomeScreen';
import { PET_START_KEY, resetPetPrefs } from './petPrefs';

/** The GL views mounted so far, and how each gets its context. */
const mockContexts: (() => void)[] = [];
const mockGl = { drawingBufferWidth: 300, drawingBufferHeight: 200, endFrameEXP: jest.fn(), flushEXP: jest.fn(), bindFramebuffer: jest.fn() };
jest.mock('expo-gl', () => {
  const React = require('react');
  return {
    GLView: ({ onContextCreate }: { onContextCreate: (gl: unknown) => void }) => {
      React.useEffect(() => void mockContexts.push(() => onContextCreate(mockGl)), []);
      return null;
    },
  };
});
let mockLoad: () => Promise<unknown>;
jest.mock('./loadDog', () => ({ loadDog: () => mockLoad() }));
let mockAction = 'idle';
let mockBusy = false;
/** Seconds of the dog's time that went by. */
let mockStepped = 0;
const mockRoot = { scale: { x: 1, setScalar: jest.fn() }, position: { clone: () => ({ project: () => ({ x: 0 }) }) } };
jest.mock('@tarry/pet/dog3d', () => ({
  ...jest.requireActual('@tarry/pet/dog3d'),
  applyDogLook: () => undefined,
  createDog3D: () => ({
    root: mockRoot,
    size: { length: 2, height: 1.5 },
    get action() {
      return mockAction;
    },
  }),
}));
const mockRender = jest.fn();
jest.mock('./dogStage', () => ({
  ...jest.requireActual('./dogStage'),
  createRenderer: () => ({ setSize: () => undefined, render: mockRender, dispose: () => undefined }),
  createStage: () => ({ scene: {}, camera: {}, reach: 1 }),
  disposeModel: () => undefined,
}));
jest.mock('./dogPlay', () => ({
  createDogPlay: () => ({
    update: (dt: number) => ((mockStepped += dt), {}),
    busy: () => mockBusy,
    dispose: () => undefined,
    cancel: () => undefined,
    leavePlay: () => undefined,
  }),
}));

const loads = async () => ({ scene: { traverse: () => undefined }, timings: { file: 0, parse: 0 } });
const fails = async () => Promise.reject(new Error('GL_OUT_OF_MEMORY 0x0505'));
const marker = () => SecureStore.getItemAsync(PET_START_KEY);
let appState: (state: AppStateStatus) => Promise<void>;

beforeEach(async () => {
  await SecureStore.deleteItemAsync(PET_START_KEY);
  mockContexts.length = 0;
  mockLoad = loads;
  mockAction = 'idle';
  mockBusy = false;
  mockStepped = 0;
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const heard: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: AppStateStatus) => void) => {
    heard.push(listener);
    return { remove: () => undefined };
  }) as never);
  appState = (state) => act(async () => heard.forEach((each) => each(state)));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const context = () => act(async () => mockContexts.at(-1)!());
const frame = () => act(async () => void jest.advanceTimersByTime(20));

async function show(element = <Pet3DGLView />) {
  jest.useFakeTimers();
  const utils = await renderScreen(element);
  await act(async () => {});
  return utils;
}

test('the start is on record before the GL view is there, until the first frame is drawn', async () => {
  let written = () => {};
  jest.mocked(SecureStore.setItemAsync).mockImplementationOnce(() => new Promise<void>((done) => (written = done)));
  await show();
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(PET_START_KEY, '1');
  expect(mockContexts).toHaveLength(0);
  await act(async () => written());
  expect(mockContexts).toHaveLength(1);
});

test('a start that cannot be put on record is not risked: no GL view, the switch as it was', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
  await show(<PetHomeScreen />);
  expect(mockContexts).toHaveLength(0);
  expect(screen.getByText('강아지를 불러오지 못했어요')).toBeOnTheScreen();
  expect(appStateStore.getSnapshot().petFailed).toBe(true);
  expect(screen.getByTestId('pet-walk-switch').props.value).toBe(true);
});

test('the first frame clears the record', async () => {
  await show();
  expect(await marker()).toBe('1');
  await context();
  expect(await marker()).toBe('1');
  await frame();
  expect(mockRender).toHaveBeenCalled();
  expect(await marker()).toBeNull();
});

test('to the background before the first frame is no crash; back in front it is watched again', async () => {
  await show();
  await appState('background');
  expect(await marker()).toBeNull();
  await appState('active');
  expect(await marker()).toBe('1');
  await appState('inactive');
  expect(await marker()).toBeNull();
});

test('a view taken away before its first frame leaves no record', async () => {
  const utils = await show();
  expect(await marker()).toBe('1');
  await utils.unmount();
  await act(async () => {});
  expect(await marker()).toBeNull();
});

test('the dog is drawn at the size it has grown to', async () => {
  await show(<Pet3DGLView scale={0.6} />);
  await context();
  await frame();
  expect(mockRoot.scale.setScalar).toHaveBeenLastCalledWith(0.6);
});

test('paused, a drawn dog is not rendered', async () => {
  await show(<Pet3DGLView paused />);
  await context();
  // the first frame is drawn all the same: the start has to be seen through
  await frame();
  await frame();
  await frame();
  expect(mockRender).toHaveBeenCalledTimes(1);
});

/** A second of frames after the first picture; the test's display gives one each millisecond. */
const aSecond = async () => {
  await context();
  await frame();
  mockRender.mockClear();
  mockStepped = 0;
  await act(async () => void jest.advanceTimersByTime(1000));
  return mockRender.mock.calls.length;
};

test('a resting dog is drawn at 30 a second, and its time stays the real one', async () => {
  await show();
  const pictures = await aSecond();
  expect(pictures).toBeGreaterThanOrEqual(28);
  expect(pictures).toBeLessThanOrEqual(35);
  expect(mockStepped).toBeGreaterThan(0.94);
  expect(mockStepped).toBeLessThan(1.06);
});

test('with something under way it is drawn every frame', async () => {
  await show();
  mockBusy = true;
  expect(await aSecond()).toBeGreaterThan(900);
});

test('a release build says nothing in the log', async () => {
  const globals = globalThis as unknown as { __DEV__: boolean };
  globals.__DEV__ = false;
  try {
    await show();
    await aSecond();
    expect(console.log).not.toHaveBeenCalled();
  } finally {
    globals.__DEV__ = true;
  }
});

const FAILED = '강아지를 불러오지 못했어요';

test('a dog that cannot be drawn leaves the bars and the switch usable', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockLoad = fails;
  await show(<PetHomeScreen />);
  await context();
  expect(screen.getByText(FAILED)).toBeOnTheScreen();
  // the raw error is for the log only
  expect(screen.queryByText(/GL_OUT_OF_MEMORY/)).toBeNull();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('GL_OUT_OF_MEMORY'));
  expect(screen.getByTestId('pet-fullness')).toBeOnTheScreen();
  expect(screen.getByTestId('pet-mood')).toBeOnTheScreen();
  // it was a fault the app saw, not a crash
  expect(await marker()).toBeNull();
  await fireEvent(screen.getByTestId('pet-walk-switch'), 'valueChange', false);
  expect(screen.getByTestId('pet-walk-switch').props.value).toBe(false);
  // and on again: the home tries again at once
  mockLoad = loads;
  await fireEvent(screen.getByTestId('pet-walk-switch'), 'valueChange', true);
  await act(async () => {});
  expect(screen.queryByText(FAILED)).toBeNull();
  expect(mockContexts).toHaveLength(2);
});

test('after a crash the home does not draw the dog until the switch is turned on by hand', async () => {
  jest.useFakeTimers();
  await renderScreen(<PetHomeScreen />, {}, () => resetPetPrefs({ shown: false, stopped: 'seen' }));
  await act(async () => {});
  expect(mockContexts).toHaveLength(0);
  expect(screen.getByText('강아지를 그리다가 앱이 꺼져서 꺼 두었어요')).toBeOnTheScreen();
  await fireEvent(screen.getByTestId('pet-walk-switch'), 'valueChange', true);
  await act(async () => {});
  expect(mockContexts).toHaveLength(1);
});

test('after a failure the app saw, coming back to the app puts nothing on record', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockLoad = fails;
  await show();
  await context();
  await appState('background');
  await appState('active');
  expect(await marker()).toBeNull();
});
