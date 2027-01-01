import { act, fireEvent, screen } from '@testing-library/react-native';
import { appStateStore } from '@/state/app';
import { getMockRouter, renderScreen } from '@/test/utils';
import { PetHomeScreen } from './PetHomeScreen';

jest.mock('./Pet3DGLView', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    Pet3DGLView: ({ model, command }: { model: string; command: string }) =>
      React.createElement(Text, null, `the 3D puppy ${model} ${command}`),
  };
});

afterEach(() => jest.useRealTimers());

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

test('feeding: the dog sits, is happy, and the button is done for today', async () => {
  await show();
  await press('pet-feed');
  dog('sit');
  expect(bar('fullness')).toBe(100);
  expect(check('feed')).toBe('밥 주기, 했어요');
  expect(disabled('pet-feed')).toBe(true);
  await wait(1.8);
  dog('happy');
  await wait(2.2);
  dog('auto');
});

test('treats: each one is used up, and none are left to give', async () => {
  await show();
  await press('pet-treat');
  dog('happy');
  expect([bar('fullness'), bar('mood')]).toEqual([70, 65]);
  expect(screen.getByText('간식 2개')).toBeOnTheScreen();
  await press('pet-treat');
  await press('pet-treat');
  expect(screen.getByText('간식 0개')).toBeOnTheScreen();
  expect([bar('fullness'), bar('mood')]).toEqual([90, 95]);
  expect(disabled('pet-treat')).toBe(true);
});

test('playing spins the dog; with the feed it makes one care day', async () => {
  await show();
  await press('pet-play');
  dog('spin');
  expect(bar('mood')).toBe(90);
  expect(check('play')).toBe('놀아 주기, 했어요');
  expect(screen.getByText('돌본 날 0일')).toBeOnTheScreen();
  await press('pet-feed');
  expect(screen.getByText('돌본 날 1일')).toBeOnTheScreen();
  await press('pet-play');
  expect(screen.getByText('돌본 날 1일')).toBeOnTheScreen();
  await wait(3.2);
  dog('auto');
});

test('a new action replaces the one under way', async () => {
  await show();
  await press('pet-feed');
  await wait(1);
  await press('pet-play');
  dog('spin');
  // the feed's second step must not come
  await wait(1);
  dog('spin');
  await wait(2.2);
  dog('auto');
});

test('the walk above the tabs is on at first and can be turned off', async () => {
  await show();
  const walk = screen.getByRole('switch', { name: '탭 위에서 산책하기' });
  expect(walk.props.value).toBe(true);
  await fireEvent(walk, 'valueChange', false);
  expect(appStateStore.getSnapshot().petWalks).toBe(false);
  expect(screen.getByTestId('pet-walk-switch').props.value).toBe(false);
});
