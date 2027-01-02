import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, Keyboard, StyleSheet, type AppStateStatus } from 'react-native';
import { setPetFailed } from '@/state/app';
import { renderScreen } from '@/test/utils';
import { createStripStage, STRIP } from './dogStage';
import { resetPetPrefs, setPetShown } from './petPrefs';
import { toastFloor } from '@/ui/Toast';
import { PetWalkStrip, TARGET } from './PetWalkStrip';
import * as THREE from 'three';

let mockOnMove: ((at: number) => void) | undefined;
/** How often a view was put up: each time is a model read anew. */
let mockMounts = 0;
let mockPaused: boolean | undefined;
jest.mock('./Pet3DGLView', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    Pet3DGLView: ({ command, onMove, onPlay, paused }: { command: string; onMove: (at: number) => void; onPlay: (play: unknown) => void; paused?: boolean }) => {
      mockOnMove = onMove;
      mockPaused = paused;
      React.useEffect(() => void (mockMounts += 1), []);
      // a drawn dog says so
      React.useEffect(() => {
        onPlay({ cancel: () => undefined, leavePlay: () => undefined });
        return () => onPlay(null);
      }, [onPlay]);
      return React.createElement(Text, null, `the 3D puppy ${command}`);
    },
  };
});

const WIDTH = require('react-native').Dimensions.get('window').width as number;
/** The listeners the strip put on the keyboard and the app's state, by event. */
let listeners: Record<string, (value?: unknown) => void>;

beforeEach(() => {
  mockOnMove = undefined;
  mockMounts = 0;
  toastFloor.set(0);
  listeners = {};
  AppState.currentState = 'active';
  const heard: Record<string, ((value?: unknown) => void)[]> = {};
  const listen = (event: string, listener: (value?: unknown) => void) => {
    (heard[event] ??= []).push(listener);
    listeners[event] = (value) => heard[event]!.forEach((each) => each(value));
    return { remove: () => undefined };
  };
  jest.spyOn(Keyboard, 'addListener').mockImplementation(listen as never);
  jest.spyOn(AppState, 'addEventListener').mockImplementation(listen as never);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const show = (tab = 'todo', focused = true) => renderScreen(<PetWalkStrip tab={tab} focused={focused} />);
const dog = () => screen.queryByText(/the 3D puppy/);
const targetAt = () =>
  (StyleSheet.flatten(screen.getByTestId('pet-walk-target').props.style) as unknown as { transform: { translateX: number }[] }).transform[0]!
    .translateX;
const appState = (state: AppStateStatus) =>
  act(async () => {
    AppState.currentState = state;
    listeners.change!(state);
  });

test.each(['todo', 'bookmark', 'calendar', 'archive'])('the dog walks on the %s tab', async (tab) => {
  await show(tab);
  expect(dog()).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '강아지' })).toBeOnTheScreen();
});

test.each(['index', 'settings'])('no dog, and so no drawing, on the %s tab', async (tab) => {
  await show(tab);
  expect(dog()).toBeNull();
});

test('no dog, and so no drawing, under another screen', async () => {
  await show('todo', false);
  expect(dog()).toBeNull();
});

const outOfSight = () => {
  expect(mockPaused).toBe(true);
  expect(screen.queryByTestId('pet-walk-target')).toBeNull();
  expect(toastFloor.getSnapshot()).toBe(0);
};

test('the keyboard only puts the dog out of sight: it is not read anew', async () => {
  await show();
  await act(async () => listeners.keyboardWillShow!());
  outOfSight();
  await act(async () => listeners.keyboardWillHide!());
  expect(mockPaused).toBe(false);
  expect(screen.getByTestId('pet-walk-target')).toBeOnTheScreen();
  expect(mockMounts).toBe(1);
});

test('nor do the chat and Settings tabs', async () => {
  let setTab: (tab: string) => void = () => undefined;
  function Tabbed() {
    const [tab, set] = require('react').useState('todo');
    setTab = set;
    return <PetWalkStrip tab={tab} focused />;
  }
  await renderScreen(<Tabbed />);
  for (const tab of ['index', 'settings']) {
    await act(async () => setTab(tab));
    outOfSight();
  }
  await act(async () => setTab('calendar'));
  expect(mockPaused).toBe(false);
  expect(mockMounts).toBe(1);
});

test('toasts are told of the floor, and of its going', async () => {
  await show();
  expect(toastFloor.getSnapshot()).toBe(72);
  await act(async () => setPetShown(false));
  expect(toastFloor.getSnapshot()).toBe(0);
});

test('hidden while the app is in the background', async () => {
  await show();
  await appState('background');
  expect(dog()).toBeNull();
  await appState('active');
  expect(dog()).toBeOnTheScreen();
});

test('the switch turns the walking dog off and on', async () => {
  await show();
  await act(async () => setPetShown(false));
  expect(dog()).toBeNull();
  await act(async () => setPetShown(true));
  expect(dog()).toBeOnTheScreen();
});

test('no dog once it could not be drawn: there is no floor for it to stand on', async () => {
  await show();
  await act(async () => setPetFailed(true));
  expect(dog()).toBeNull();
});

test('switched off, there is no dog from the start', async () => {
  await renderScreen(<PetWalkStrip tab="todo" focused />, {}, () => resetPetPrefs({ shown: false }));
  expect(dog()).toBeNull();
});

test('the touch target follows the dog across the screen', async () => {
  await show();
  for (const at of [0.1, 0.9]) {
    await act(async () => mockOnMove!(at));
    expect(targetAt()).toBeCloseTo(at * WIDTH - TARGET / 2);
  }
});

test('a tap pets the dog, then it goes back to its round', async () => {
  await show();
  jest.useFakeTimers();
  await fireEvent.press(screen.getByRole('button', { name: '강아지' }));
  expect(screen.getByText('the 3D puppy happy')).toBeOnTheScreen();
  await act(async () => void jest.advanceTimersByTime(2500));
  expect(screen.getByText('the 3D puppy auto')).toBeOnTheScreen();
});

test('the walk range comes from the width: the dog stays its size and walks further on a wider screen', () => {
  const size = { length: 2.4, height: 1.8 };
  const edge = (width: number) => {
    const { camera, reach } = createStripStage(new THREE.Group(), size, width / STRIP.height);
    camera.updateMatrixWorld(true);
    const x = (units: number) => ((new THREE.Vector3(units, 0, 0).project(camera).x + 1) / 2) * width;
    return { turn: width - x(reach), high: x(size.height) - x(0) };
  };
  for (const width of [375, 440, 900]) {
    // it turns back with its middle under a dog's width from the edge, and more than half of itself
    expect(edge(width).turn).toBeGreaterThan(((size.length / size.height) * STRIP.dog) / 2);
    expect(edge(width).turn).toBeLessThan((size.length / size.height) * STRIP.dog);
    expect(edge(width).high).toBeCloseTo(STRIP.dog, 0);
  }
});
