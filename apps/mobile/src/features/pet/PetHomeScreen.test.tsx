import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { appStateStore } from '@/state/app';
import { fakes, finger } from '@/test/petMocks';
import { getMockRouter, renderScreen } from '@/test/utils';
import { PetHomeScreen } from './PetHomeScreen';

jest.mock('@tarry/pet/dog3d', () => require('@/test/petMocks').fakeDog3D(jest.requireActual('@tarry/pet/dog3d')));
jest.mock('./Pet3DGLView', () => ({ Pet3DGLView: require('@/test/petMocks').FakePet3DGLView }));

beforeEach(() => fakes.reset());
afterEach(() => {
  delete (globalThis as Record<string, unknown>).__mockFocused;
  jest.useRealTimers();
});

async function show() {
  await renderScreen(<PetHomeScreen />);
  jest.useFakeTimers();
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const wait = (seconds: number) => act(async () => void jest.advanceTimersByTime(seconds * 1000));
const dog = (command: string) => expect(screen.getByText(`the 3D puppy v2 ${command}`)).toBeOnTheScreen();
const bar = (name: 'fullness' | 'mood') => screen.getByTestId(`pet-${name}`).props.accessibilityValue.now;
const check = (name: 'feed' | 'play') => screen.getByTestId(`pet-check-${name}`).props.accessibilityLabel;
const disabled = (id: string) => screen.getByTestId(id).props.accessibilityState.disabled;

test('starts with the dog on its own and nothing done today', async () => {
  await show();
  dog('auto');
  expect([bar('fullness'), bar('mood')]).toEqual([60, 50]);
  expect(check('feed')).toBe('밥 주기, 아직이에요');
  expect(check('play')).toBe('놀아 주기, 아직이에요');
  expect(screen.getByText('간식 3개')).toBeOnTheScreen();
  expect(screen.getByText('돌본 날 0일')).toBeOnTheScreen();
  expect(screen.getByText('미리 보기예요. 아직 저장되지 않아요.')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로' }));
  expect(getMockRouter().back).toHaveBeenCalled();
});

test('a tap on the dog pets it, then it is on its own again', async () => {
  await show();
  await press('pet-room');
  dog('happy');
  await wait(2.5);
  dog('auto');
  expect(bar('mood')).toBe(50);
});

const flick = (velocityX: number, velocityY: number) =>
  act(async () => fireGestureHandler(getByGestureTestId('pet-flick'), [{ velocityX, velocityY }]));

test('feeding tosses a treat, and the button is done for today', async () => {
  await show();
  await press('pet-feed');
  expect(fakes.tosses).toHaveLength(1);
  expect(bar('fullness')).toBe(100);
  expect(check('feed')).toBe('밥 주기, 했어요');
  expect(disabled('pet-feed')).toBe(true);
});

test('treats: each one is tossed and used up, and none are left to give', async () => {
  await show();
  await press('pet-treat');
  expect([bar('fullness'), bar('mood')]).toEqual([70, 65]);
  expect(screen.getByText('간식 2개')).toBeOnTheScreen();
  await press('pet-treat');
  // a new toss takes the place of the one under way
  expect(fakes.tosses[0]!.cancel).toHaveBeenCalled();
  await press('pet-treat');
  expect(fakes.tosses).toHaveLength(3);
  expect(screen.getByText('간식 0개')).toBeOnTheScreen();
  expect([bar('fullness'), bar('mood')]).toEqual([90, 95]);
  expect(disabled('pet-treat')).toBe(true);
});

test('Play throws in the room, without a scrim; a throw brought back makes the care day with the feed', async () => {
  await show();
  await press('pet-play');
  expect(screen.queryByTestId('pet-scrim')).toBeNull();
  await fakes.view!.frames(1);
  expect(bar('mood')).toBe(50);
  await flick(0, -900);
  fakes.fetches[0]!.finish();
  await fakes.view!.frames(0.5);
  expect(bar('mood')).toBe(90);
  expect(check('play')).toBe('놀아 주기, 했어요');
  expect(screen.getByText('돌본 날 0일')).toBeOnTheScreen();
  await press('pet-feed');
  expect(screen.getByText('돌본 날 1일')).toBeOnTheScreen();
  // feeding put play mode away at once
  expect(screen.queryByTestId('pet-play-area')).toBeNull();
  expect(fakes.tosses).toHaveLength(1);
});

test('holding the dog opens the menu here too', async () => {
  await show();
  await finger.down('pet-dog');
  await wait(1);
  await finger.up('pet-dog');
  await press('pet-menu-feed');
  expect(fakes.tosses).toHaveLength(1);
  expect(check('feed')).toBe('밥 주기, 했어요');
});

test('another screen over this one, or the background, cancels the toss', async () => {
  let background = (_: string) => {};
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    background = listener;
    return { remove: () => undefined };
  }) as never);
  await show();
  await press('pet-treat');
  await act(async () => background('background'));
  expect(fakes.tosses[0]!.cancel).toHaveBeenCalled();
  expect(fakes.tosses[0]!.dispose).toHaveBeenCalled();
  await press('pet-treat');
  (globalThis as Record<string, unknown>).__mockFocused = false;
  await press('pet-room');
  expect(fakes.tosses[1]!.cancel).toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('the walk above the tabs is on at first and can be turned off', async () => {
  await show();
  const walk = screen.getByRole('switch', { name: '탭 위에서 산책하기' });
  expect(walk.props.value).toBe(true);
  await fireEvent(walk, 'valueChange', false);
  expect(appStateStore.getSnapshot().petWalks).toBe(false);
  expect(screen.getByTestId('pet-walk-switch').props.value).toBe(false);
});
