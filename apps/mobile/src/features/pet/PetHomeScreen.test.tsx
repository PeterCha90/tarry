import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { PetVault } from '@tarry/client';
import { newPet } from '@tarry/shared';
import { createStore } from '@/data/store';
import { appStateStore, setPetFailed } from '@/state/app';
import { fakes, finger } from '@/test/petMocks';
import { getMockRouter, renderScreen } from '@/test/utils';
import { PetHomeScreen } from './PetHomeScreen';
import { PetScene } from './PetScene';
import { bootstrapPetPrefs, resetPetPrefs } from './petPrefs';

jest.mock('@tarry/pet/dog3d', () => require('@/test/petMocks').fakeDog3D(jest.requireActual('@tarry/pet/dog3d')));
jest.mock('./Pet3DGLView', () => ({ Pet3DGLView: require('@/test/petMocks').FakePet3DGLView }));

beforeEach(() => fakes.reset());
afterEach(() => {
  delete (globalThis as Record<string, unknown>).__mockFocused;
  jest.useRealTimers();
});

/** What is behind the menu or play mode is hidden from a screen reader, and so from the queries by default. */
const HIDDEN = { includeHiddenElements: true };
async function show() {
  await renderScreen(<PetHomeScreen />);
  jest.useFakeTimers();
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id, HIDDEN));
const wait = (seconds: number) => act(async () => void jest.advanceTimersByTime(seconds * 1000));
const dog = (command: string) => expect(screen.getByText(`the 3D puppy ${command}`)).toBeOnTheScreen();
const bar = (name: 'fullness' | 'mood') => screen.getByTestId(`pet-${name}`, HIDDEN).props.accessibilityValue.now;
const check = (name: 'feed' | 'play') => screen.getByTestId(`pet-check-${name}`, HIDDEN).props.accessibilityLabel;
const disabled = (id: string) => screen.getByTestId(id, HIDDEN).props.accessibilityState.disabled;

test('starts with the dog on its own and nothing done today', async () => {
  await show();
  dog('auto');
  expect([bar('fullness'), bar('mood')]).toEqual([60, 50]);
  expect(check('feed')).toBe('밥 주기, 아직이에요');
  expect(check('play')).toBe('놀아 주기, 아직이에요');
  expect(screen.getByText('간식 3개')).toBeOnTheScreen();
  expect(screen.getByText('돌본 날 0일', HIDDEN)).toBeOnTheScreen();
  expect(screen.queryByTestId('pet-offline')).toBeNull();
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

/** The dog catches and eats what is in the air. */
const eaten = async () => {
  fakes.tosses.at(-1)!.finish();
  await fakes.view!.frames(0.5);
};

test('two quick taps on Treat are one treat; once it is eaten the next tap counts', async () => {
  await show();
  await press('pet-treat');
  await press('pet-treat');
  expect(fakes.tosses).toHaveLength(1);
  expect(fakes.tosses[0]!.cancel).not.toHaveBeenCalled();
  expect(screen.getByText('간식 2개')).toBeOnTheScreen();
  await eaten();
  await press('pet-treat');
  expect(fakes.tosses).toHaveLength(2);
  expect(screen.getByText('간식 1개')).toBeOnTheScreen();
});

/** The dog has the treat in its mouth: the toss goes on, and nothing is in the air. */
const chewing = () => void (fakes.tosses.at(-1)!.phase = 'chewing');

test('a Treat tap while the dog chews takes the place of that toss and spends a second treat', async () => {
  await show();
  await press('pet-treat');
  fakes.tosses[0]!.phase = 'flying';
  await press('pet-treat');
  expect(fakes.tosses).toHaveLength(1);
  chewing();
  await press('pet-treat');
  expect(fakes.tosses).toHaveLength(2);
  expect(fakes.tosses[0]!.cancel).toHaveBeenCalled();
  expect(screen.getByText('간식 1개')).toBeOnTheScreen();
});

test('a Feed tap while the dog chews counts the meal', async () => {
  await show();
  await press('pet-treat');
  chewing();
  await press('pet-feed');
  expect(fakes.tosses).toHaveLength(2);
  expect(check('feed')).toBe('밥 주기, 했어요');
  expect(bar('fullness')).toBe(100);
});

test('treats: each one is tossed and used up, and none are left to give', async () => {
  await show();
  await press('pet-treat');
  expect([bar('fullness'), bar('mood')]).toEqual([70, 65]);
  expect(screen.getByText('간식 2개')).toBeOnTheScreen();
  await eaten();
  await press('pet-treat');
  await eaten();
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
  expect(screen.getByText('돌본 날 0일', HIDDEN)).toBeOnTheScreen();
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
  const heard: ((state: string) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    heard.push(listener);
    background = (state) => heard.forEach((each) => each(state));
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
  const walk = screen.getByRole('switch', { name: '화면에 강아지 보이기' });
  expect(walk.props.value).toBe(true);
  await fireEvent(walk, 'valueChange', false);
  expect(screen.getByTestId('pet-walk-switch').props.value).toBe(false);
  // remembered on the phone
  jest.useRealTimers();
  await act(async () => {});
  resetPetPrefs({ shown: true });
  expect(await act(async () => bootstrapPetPrefs())).toEqual({ shown: false });
});

test('turning the switch gives a dog that could not be drawn another try', async () => {
  await show();
  await act(async () => setPetFailed(true));
  await fireEvent(screen.getByTestId('pet-walk-switch'), 'valueChange', true);
  expect(appStateStore.getSnapshot().petFailed).toBe(false);
});

test('until the dog is drawn there is nothing to touch or press', async () => {
  fakes.loading = true;
  await show();
  expect(screen.queryByTestId('pet-dog')).toBeNull();
  for (const id of ['pet-feed', 'pet-treat', 'pet-play']) expect(disabled(id)).toBe(true);
  await fakes.view!.attach();
  expect(screen.getByTestId('pet-dog')).toBeOnTheScreen();
  for (const id of ['pet-feed', 'pet-treat', 'pet-play']) expect(disabled(id)).toBe(false);
  await fakes.view!.fail();
  expect(screen.queryByTestId('pet-dog')).toBeNull();
  expect(disabled('pet-feed')).toBe(true);
});

// the dog cannot be had, and the day must count all the same
test.each([
  ['failed', () => setPetFailed(true)],
  ['stopped after a crash', () => resetPetPrefs({ shown: false, stopped: 'seen' })],
])('a dog that %s: the buttons count the care themselves', async (_, arrange) => {
  fakes.loading = true;
  await renderScreen(<PetHomeScreen />, {}, arrange);
  await press('pet-feed');
  expect(check('feed')).toBe('밥 주기, 했어요');
  await press('pet-treat');
  expect(screen.getByText('간식 2개')).toBeOnTheScreen();
  await press('pet-play');
  expect(check('play')).toBe('놀아 주기, 했어요');
  expect(screen.getByText('돌본 날 1일')).toBeOnTheScreen();
  expect(fakes.tosses).toHaveLength(0);
});

test('with no dog, a double tap on Treat is one treat', async () => {
  fakes.loading = true;
  let done = () => {};
  const care = jest.fn(() => new Promise<{ ok: true; value: undefined }>((r) => (done = () => r({ ok: true, value: undefined }))));
  await renderScreen(<PetHomeScreen />, {}, (ports) => {
    ports.pet = { ...ports.pet, care };
    setPetFailed(true);
  });
  await press('pet-treat');
  await press('pet-treat');
  await press('pet-play');
  expect(care.mock.calls).toEqual([['treat']]);
  await act(async () => done());
  await press('pet-play');
  expect(care.mock.calls).toEqual([['treat'], ['play']]);
});

test('holding the dog scrolls the page to the menu', async () => {
  const scrollTo = jest.spyOn(require('react-native').ScrollView.prototype, 'scrollTo');
  await show();
  await finger.down('pet-dog');
  await wait(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  scrollTo.mockRestore();
});

test('behind the menu a screen reader finds only the menu', async () => {
  await show();
  await finger.down('pet-dog');
  await wait(1);
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByTestId('pet-feed')).toBeNull();
  await press('pet-menu-outside');
  expect(screen.getByRole('switch')).toBeOnTheScreen();
});

test('a new day clears the checks when the app comes to the front', async () => {
  const heard: ((state: string) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    heard.push(listener);
    return { remove: () => undefined };
  }) as never);
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 12) });
  await renderScreen(<PetHomeScreen />);
  await press('pet-feed');
  expect(disabled('pet-feed')).toBe(true);
  jest.setSystemTime(new Date(2027, 0, 2, 13));
  await act(async () => heard.forEach((each) => each('active')));
  expect(disabled('pet-feed')).toBe(false);
  expect(check('feed')).toBe('밥 주기, 아직이에요');
  // and what has run out since is gone
  expect(bar('fullness')).toBe(0);
  jest.restoreAllMocks();
});

const memory = (): PetVault => {
  const kept = new Map<string, string>();
  return {
    read: async (key) => kept.get(key) ?? null,
    write: async (key, value) => void kept.set(key, value),
    remove: async (key) => void kept.delete(key),
  };
};
const fetchOne = async () => {
  await flick(0, -900);
  fakes.fetches.at(-1)!.finish();
  await fakes.view!.frames(0.5);
};

test('a boomerang brought back counts as play once a day', async () => {
  await show();
  await press('pet-feed');
  await press('pet-play');
  await fakes.view!.frames(1);
  await fetchOne();
  expect(screen.getByText('돌본 날 1일', HIDDEN)).toBeOnTheScreen();
  await fetchOne();
  expect(fakes.fetches).toHaveLength(2);
  expect(screen.getByText('돌본 날 1일', HIDDEN)).toBeOnTheScreen();
});

test('shows saved days after a restart', async () => {
  const petVault = memory();
  const first = await renderScreen(<PetHomeScreen />, { petVault });
  await act(async () => void (await first.ports.pet.care('feed')));
  await act(async () => void (await first.ports.pet.care('play')));
  await first.unmount();
  await renderScreen(<PetHomeScreen />, { petVault });
  expect(screen.getByText('돌본 날 1일')).toBeOnTheScreen();
});

test('offline: the three buttons are off and the reason is shown', async () => {
  const record = newPet('dog-03', new Date());
  await renderScreen(<PetHomeScreen />, {}, (ports) => {
    ports.pet = { ...ports.pet, state: createStore({ record, online: false }) };
  });
  for (const id of ['pet-feed', 'pet-treat', 'pet-play']) expect(disabled(id)).toBe(true);
  expect(screen.getByText('연결되면 돌볼 수 있어요')).toBeOnTheScreen();
  await finger.down('pet-dog');
  await act(async () => new Promise((r) => setTimeout(r, 1100)));
  for (const id of ['pet-menu-feed', 'pet-menu-play']) expect(screen.getByTestId(id).props.accessibilityState.disabled).toBe(true);
});

test('a care that is refused says why', async () => {
  await renderScreen(<PetHomeScreen />, {}, (ports) => {
    ports.pet = { ...ports.pet, care: async () => ({ ok: false, error: '연결되면 돌볼 수 있어요' }) };
  });
  await press('pet-treat');
  expect(screen.getByText('연결되면 돌볼 수 있어요')).toBeOnTheScreen();
});

test('the switch says 화면에 강아지 보이기 and moves the floor', async () => {
  await renderScreen(
    <PetScene tab="todo">
      <PetHomeScreen />
    </PetScene>,
  );
  const floor = () => screen.toJSON() && JSON.stringify(screen.toJSON()).includes('"paddingBottom":72');
  expect(screen.getByText('화면에 강아지 보이기')).toBeOnTheScreen();
  expect(floor()).toBe(true);
  await fireEvent(screen.getByTestId('pet-walk-switch'), 'valueChange', false);
  expect(floor()).toBe(false);
});
