import { useState } from 'react';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, Keyboard, StyleSheet, Text, type AppStateStatus } from 'react-native';
import * as Haptics from 'expo-haptics';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { flingThrow } from '@tarry/pet/dog3d';
import { petView } from '@tarry/shared';
import { appStateStore, setPetCovers } from '@/state/app';
import { fakes, finger } from '@/test/petMocks';
import { renderScreen } from '@/test/utils';
import { FLICK_POINTS_PER_UNIT } from './dogPlay';
import { STRIP } from './dogStage';
import { PetScene } from './PetScene';
import { PetWalkStrip } from './PetWalkStrip';

jest.mock('@tarry/pet/dog3d', () => require('@/test/petMocks').fakeDog3D(jest.requireActual('@tarry/pet/dog3d')));
jest.mock('./Pet3DGLView', () => ({ Pet3DGLView: require('@/test/petMocks').FakePet3DGLView }));

const DOG = 'pet-walk-dog';
let listeners: Record<string, (value?: unknown) => void>;

beforeEach(() => {
  fakes.reset();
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

let setTab: (tab: string) => void = () => undefined;
function Tabbed() {
  const [tab, set] = useState('todo');
  setTab = set;
  return <PetWalkStrip tab={tab} focused />;
}

let ports: Awaited<ReturnType<typeof renderScreen>>['ports'];
async function show() {
  const utils = await renderScreen(<Tabbed />);
  ports = utils.ports;
  jest.useFakeTimers();
  return utils;
}
const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const home = () => petView(ports.pet.state.getSnapshot().record!, new Date());
const care = (action: 'feed' | 'treat' | 'play') => act(async () => void (await ports.pet.care(action)));
const menu = () => screen.queryByTestId('pet-menu');
const height = () => (StyleSheet.flatten(screen.getByTestId('pet-walk').props.style) as { height: number }).height;

async function hold() {
  await finger.down(DOG);
  await wait(1000);
  await finger.up(DOG);
  await wait(200);
}
const choose = async (id: 'feed' | 'play') => fireEvent.press(screen.getByTestId(`pet-menu-${id}`));
const flick = (velocityX: number, velocityY: number) =>
  act(async () => fireGestureHandler(getByGestureTestId('pet-flick'), [{ velocityX, velocityY }]));

async function startPlay() {
  await hold();
  await choose('play');
  await fakes.view!.frames(1);
}

test('a short tap pets and does not open the menu', async () => {
  await show();
  await finger.down(DOG);
  await wait(300);
  await finger.up(DOG);
  await wait(200);
  expect(menu()).toBeNull();
  expect(screen.getByText('the 3D puppy happy')).toBeOnTheScreen();
});

test('a second of holding opens the menu with a light tap of the phone, and the dog stands still', async () => {
  await show();
  await finger.down(DOG);
  await wait(900);
  expect(menu()).toBeNull();
  expect(screen.getByText('the 3D puppy idle')).toBeOnTheScreen();
  await wait(100);
  expect(menu()).toBeOnTheScreen();
  expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
  expect(screen.getByRole('button', { name: '밥 주기' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '놀아 주기' })).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('pet-menu-outside'));
  expect(menu()).toBeNull();
});

test('moving the finger gives up the hold', async () => {
  await show();
  await finger.down(DOG);
  await wait(500);
  await finger.move(DOG, 30);
  await wait(1000);
  expect(menu()).toBeNull();
});

test('the menu stays whole on the screen at either edge', async () => {
  await show();
  const width = require('react-native').Dimensions.get('window').width as number;
  for (const at of [0, 1]) {
    await act(async () => fakes.view!.move(at));
    await hold();
    const { left } = StyleSheet.flatten(screen.getByTestId('pet-menu').props.style) as { left: number };
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 232).toBeLessThanOrEqual(width - 8);
    await fireEvent.press(screen.getByTestId('pet-menu-outside'));
  }
});

test('Feed tosses a treat: the meal first, then treats, then it is disabled with the reason', async () => {
  await show();
  await hold();
  await choose('feed');
  expect(menu()).toBeNull();
  expect(fakes.tosses).toHaveLength(1);
  expect(home()).toMatchObject({ fed: true, treats: 3 });

  // while it runs the idle round does not move the dog
  fakes.view!.dog.update.mockClear();
  await fakes.view!.frames(1);
  expect(fakes.tosses[0]!.update).toHaveBeenCalledTimes(10);
  expect(fakes.view!.dog.update).not.toHaveBeenCalled();
  fakes.tosses[0]!.finish();
  await fakes.view!.frames(0.5);
  expect(fakes.tosses[0]!.dispose).toHaveBeenCalled();
  expect(fakes.view!.dog.update).toHaveBeenCalled();

  for (const treats of [2, 1, 0]) {
    await hold();
    await choose('feed');
    expect(home().treats).toBe(treats);
  }
  expect(fakes.tosses).toHaveLength(4);
  await hold();
  expect(screen.getByTestId('pet-menu-feed').props.accessibilityState.disabled).toBe(true);
  expect(screen.getByText('오늘 밥은 먹었어요. 간식이 없어요.')).toBeOnTheScreen();
  await choose('feed');
  expect(fakes.tosses).toHaveLength(4);
});

test('Play makes the same picture taller; a weak flick does not throw and a real one fetches', async () => {
  await show();
  await startPlay();
  expect(screen.getAllByText(/the 3D puppy/)).toHaveLength(1);
  expect(height()).toBeGreaterThan(STRIP.height);
  expect(screen.getByTestId('pet-scrim')).toBeOnTheScreen();
  expect(screen.queryByTestId('pet-walk-target')).toBeNull();

  await flick(0, -150);
  await flick(900, 400);
  expect(fakes.fetches).toHaveLength(0);

  await flick(200, -900);
  expect(fakes.fetches).toHaveLength(1);
  const { velocity, bounds, drop } = fakes.fetches[0]!.options;
  expect(velocity).toEqual(flingThrow({ x: 200, y: -900 }, { pointsPerUnit: FLICK_POINTS_PER_UNIT }));
  expect(velocity.z).toBeLessThan(0);
  expect(bounds.maxZ).toBeLessThan(drop.z);
  // not another while this one is out
  await flick(0, -900);
  expect(fakes.fetches).toHaveLength(1);
});

test('a fetch brought back counts as a play, once for each throw', async () => {
  await show();
  await startPlay();
  await flick(0, -900);
  await fakes.view!.frames(0.5);
  expect(home().played).toBe(false);
  fakes.fetches[0]!.finish();
  await fakes.view!.frames(0.5);
  expect(home()).toMatchObject({ played: true, mood: 90 });
  // ready again
  await flick(0, -900);
  expect(fakes.fetches).toHaveLength(2);
  fakes.fetches[1]!.finish();
  await fakes.view!.frames(0.5);
  expect(home().mood).toBe(100);
});

test('closing play mode cancels the fetch, and the dog walks back before the picture shrinks', async () => {
  await show();
  await startPlay();
  await flick(0, -900);
  fakes.view!.dog.root.position.z = -2;
  await fireEvent.press(screen.getByRole('button', { name: '놀이 끝내기' }));
  expect(fakes.fetches[0]!.cancel).toHaveBeenCalled();
  expect(fakes.fetches[0]!.dispose).toHaveBeenCalled();
  expect(screen.queryByTestId('pet-scrim')).toBeNull();
  expect(height()).toBeGreaterThan(STRIP.height);
  await fakes.view!.frames(3);
  expect(fakes.view!.dog.root.position.z).toBe(0);
  expect(height()).toBe(STRIP.height);
  expect(screen.getByTestId('pet-walk-target')).toBeOnTheScreen();
  expect(home().played).toBe(false);
});

test('a tap on the dimmed area leaves play mode', async () => {
  await show();
  await startPlay();
  await fireEvent.press(screen.getByTestId('pet-scrim'));
  await fakes.view!.frames(1);
  expect(height()).toBe(STRIP.height);
});

test('changing tab ends play mode and cancels a toss', async () => {
  await show();
  await hold();
  await choose('feed');
  await act(async () => setTab('calendar'));
  expect(fakes.tosses[0]!.cancel).toHaveBeenCalled();
  expect(fakes.tosses[0]!.dispose).toHaveBeenCalled();

  await startPlay();
  await flick(0, -900);
  await act(async () => setTab('archive'));
  expect(fakes.fetches[0]!.cancel).toHaveBeenCalled();
  expect(fakes.fetches[0]!.dispose).toHaveBeenCalled();
  await fakes.view!.frames(3);
  expect(height()).toBe(STRIP.height);
  expect(screen.queryByTestId('pet-play-area')).toBeNull();
});

test.each([
  ['the app goes to the background', async () => {
    await act(async () => {
      AppState.currentState = 'background' as AppStateStatus;
      listeners.change!('background');
    });
  }],
  ['the keyboard opens', async () => act(async () => listeners.keyboardWillShow!())],
])('when %s, what is under way is cancelled and its prop disposed', async (_, happen) => {
  await show();
  await hold();
  await choose('feed');
  await happen();
  // no target and no menu; in the background nothing is drawn at all
  expect(screen.queryByTestId('pet-walk-target')).toBeNull();
  expect(fakes.tosses[0]!.cancel).toHaveBeenCalled();
  expect(fakes.tosses[0]!.dispose).toHaveBeenCalled();
});

test('holding or dragging the dog cancels the toss under way', async () => {
  await show();
  await hold();
  await choose('feed');
  await finger.down(DOG);
  await finger.move(DOG, 30);
  await finger.up(DOG);
  expect(fakes.tosses[0]!.cancel).toHaveBeenCalled();
  await hold();
  await choose('feed');
  await hold();
  expect(fakes.tosses[1]!.cancel).toHaveBeenCalled();
});

test('the meal given at the home is gone from the menu too', async () => {
  await show();
  for (const action of ['feed', 'treat', 'treat', 'treat'] as const) await care(action);
  await hold();
  expect(screen.getByTestId('pet-menu-feed').props.accessibilityState.disabled).toBe(true);
});

test('no target before the dog is drawn, and none after drawing fails', async () => {
  fakes.loading = true;
  await show();
  expect(screen.queryByTestId('pet-walk-target')).toBeNull();
  await fakes.view!.attach();
  expect(screen.getByTestId('pet-walk-target')).toBeOnTheScreen();
  await hold();
  await fakes.view!.fail();
  expect(screen.queryByTestId('pet-walk-target')).toBeNull();
  expect(menu()).toBeNull();
});

test('a press that became a drag does not pet, and the next tap does', async () => {
  await show();
  await finger.down(DOG);
  await finger.move(DOG, 30);
  await finger.up(DOG);
  await wait(200);
  expect(screen.getByText('the 3D puppy auto')).toBeOnTheScreen();
  await finger.down(DOG);
  await finger.up(DOG);
  await wait(200);
  expect(screen.getByText('the 3D puppy happy')).toBeOnTheScreen();
});

test('a drag that leaves the dog and comes back neither pets nor opens the menu', async () => {
  await show();
  await finger.down(DOG);
  await finger.move(DOG, 500);
  await wait(200);
  await finger.move(DOG, 0);
  await wait(1000);
  await finger.up(DOG);
  await wait(200);
  expect(screen.getByText('the 3D puppy auto')).toBeOnTheScreen();
  expect(menu()).toBeNull();
});

test('after a drag lifted outside the dog, a screen reader can still pet it', async () => {
  await show();
  await finger.down(DOG);
  await finger.move(DOG, 500);
  await finger.up(DOG);
  await wait(200);
  // activation by a screen reader: a press with no touch around it
  await fireEvent.press(screen.getByTestId(DOG));
  expect(screen.getByText('the 3D puppy happy')).toBeOnTheScreen();
});

test('a dog target removed under the finger leaves nothing held', async () => {
  await show();
  await finger.down(DOG);
  expect(screen.getByText('the 3D puppy idle')).toBeOnTheScreen();
  await fakes.view!.fail();
  expect(screen.getByText('the 3D puppy auto')).toBeOnTheScreen();
});

test('the menu after midnight gives the new day\'s meal, not a treat', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 23, 59) });
  await show();
  jest.setSystemTime(new Date(2027, 0, 1, 23, 59));
  await hold();
  await choose('feed');
  fakes.tosses[0]!.finish();
  await fakes.view!.frames(0.5);
  jest.setSystemTime(new Date(2027, 0, 2, 0, 1));
  await hold();
  await choose('feed');
  expect(home()).toMatchObject({ fed: true, treats: 3 });
});

test('the app coming to the front on another day clears the checks', async () => {
  await show();
  jest.setSystemTime(new Date(2027, 0, 1, 12, 0));
  await care('feed');
  jest.setSystemTime(new Date(2027, 0, 2, 9, 0));
  await act(async () => listeners.change!('active'));
  await hold();
  await choose('feed');
  expect(home()).toMatchObject({ fed: true, treats: 3 });
});

test('a screen reader stays out of the tab behind the menu and behind play mode', async () => {
  await show();
  const covers = () => appStateStore.getSnapshot().petCovers;
  await hold();
  expect(covers()).toBe(true);
  expect(screen.getByRole('button', { name: '메뉴 닫기' })).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('pet-menu-outside'));
  expect(covers()).toBe(false);
  await startPlay();
  expect(covers()).toBe(true);
  await fireEvent.press(screen.getByTestId('pet-play-close'));
  expect(covers()).toBe(false);
});

test('the tab\'s screen is hidden from a screen reader while it is covered', async () => {
  await renderScreen(
    <PetScene tab="todo">
      <Text>the list</Text>
    </PetScene>,
  );
  expect(screen.getByText('the list')).toBeOnTheScreen();
  await act(async () => setPetCovers(true));
  expect(screen.queryByText('the list')).toBeNull();
  expect(screen.getByText('the list', { includeHiddenElements: true })).toBeOnTheScreen();
});
