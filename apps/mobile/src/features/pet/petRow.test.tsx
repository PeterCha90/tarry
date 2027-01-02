import { act, fireEvent, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import SettingsTab from '@/app/(tabs)/settings';
import { appStateStore, setPetFailed } from '@/state/app';
import { getMockRouter, renderScreen } from '@/test/utils';
import { PET_PREFS_KEY, resetPetPrefs } from './petPrefs';

const globals = globalThis as unknown as { __DEV__: boolean; __mockFocused?: boolean };
afterEach(() => {
  globals.__DEV__ = true;
  delete globals.__mockFocused;
});

const value = () => screen.getByTestId('pet-row-switch').props.value as boolean;
const LINE = '강아지를 그리다가 앱이 꺼져서 꺼 두었어요';

// the switch is on at first: a release build without this row would leave no way to turn the dog off
test('the row is there for everyone, opens the home and holds the switch', async () => {
  globals.__DEV__ = false;
  await renderScreen(<SettingsTab />);
  await fireEvent.press(screen.getByTestId('open-pet'));
  expect(getMockRouter().push).toHaveBeenCalledWith('/pet');
  expect(screen.getByRole('switch', { name: '화면에 강아지 보이기' })).toBeOnTheScreen();
  expect(value()).toBe(true);
  expect(screen.queryByText(LINE)).toBeNull();
  // iOS gives a switch `alignSelf: 'flex-start'` of its own, which would put it at the top of the row
  expect(screen.getByTestId('pet-row-switch')).toHaveStyle({ alignSelf: 'center' });
});

test('the switch on the row works when the dog could not be drawn', async () => {
  await renderScreen(<SettingsTab />, {}, () => setPetFailed(true));
  await fireEvent(screen.getByTestId('pet-row-switch'), 'valueChange', false);
  expect(value()).toBe(false);
  await act(async () => {});
  expect(await SecureStore.getItemAsync(PET_PREFS_KEY)).toBe('{"shown":false}');
  // and on again: the dog gets another try
  expect(appStateStore.getSnapshot().petFailed).toBe(true);
  await fireEvent(screen.getByTestId('pet-row-switch'), 'valueChange', true);
  expect(appStateStore.getSnapshot().petFailed).toBe(false);
});

test('after a crash it says so once, and the switch tries again', async () => {
  globals.__mockFocused = true;
  const utils = await renderScreen(<SettingsTab />, {}, () => resetPetPrefs({ shown: false, stopped: 'new' }));
  expect(screen.getByText(LINE)).toBeOnTheScreen();
  // leaving Settings: it has been read
  await utils.unmount();
  await act(async () => {});
  expect(await SecureStore.getItemAsync(PET_PREFS_KEY)).toBe('{"shown":false,"stopped":"seen"}');
});

test('turning the switch on takes the line away', async () => {
  await renderScreen(<SettingsTab />, {}, () => resetPetPrefs({ shown: false, stopped: 'new' }));
  await fireEvent(screen.getByTestId('pet-row-switch'), 'valueChange', true);
  expect(value()).toBe(true);
  expect(screen.queryByText(LINE)).toBeNull();
});
