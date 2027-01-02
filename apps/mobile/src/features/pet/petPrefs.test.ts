import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  atLaunch,
  bootstrapPetPrefs,
  parsePetPrefs,
  PET_PREFS_KEY,
  PET_START_KEY,
  petDefaultOn,
  petDrawStarts,
  petDrawSurvived,
  resetPetPrefs,
  setPetShown,
} from './petPrefs';

beforeEach(async () => {
  await SecureStore.deleteItemAsync(PET_PREFS_KEY);
  await SecureStore.deleteItemAsync(PET_START_KEY);
  resetPetPrefs();
});
afterEach(() => jest.restoreAllMocks());

const android = () => jest.replaceProperty(Platform, 'OS', 'android');

test('on an iPhone the dog is shown until the switch has been touched', async () => {
  expect(PET_PREFS_KEY).toBe('tarry.pet.prefs');
  expect(petDefaultOn()).toBe(true);
  expect(parsePetPrefs(null)).toEqual({ shown: true });
  expect(await bootstrapPetPrefs()).toEqual({ shown: true });
});

test('on Android it is off until the dog has been seen to run there; a stored value still wins', async () => {
  android();
  expect(petDefaultOn()).toBe(false);
  expect(await bootstrapPetPrefs()).toEqual({ shown: false });
  await setPetShown(true);
  expect(await bootstrapPetPrefs()).toEqual({ shown: true });
});

test.each([
  ['{"shown":true}', { shown: true }],
  ['{"shown":false}', { shown: false }],
  ['{"shown":false,"stopped":"new"}', { shown: false, stopped: 'new' }],
  // unreadable: as if never written
  ['x', { shown: true }],
  ['null', { shown: true }],
  ['{}', { shown: true }],
  ['{"shown":"no"}', { shown: true }],
])('stored %s reads as %j', (raw, prefs) => {
  expect(parsePetPrefs(raw)).toEqual(prefs);
});

test.each([true, false])('what the user set (%s) is still there after a restart', async (shown) => {
  await setPetShown(shown);
  resetPetPrefs({ shown: !shown });
  expect(await bootstrapPetPrefs()).toEqual({ shown });
});

test('quick taps are saved in order', async () => {
  void setPetShown(false);
  void setPetShown(true);
  await setPetShown(false);
  expect(await SecureStore.getItemAsync(PET_PREFS_KEY)).toBe('{"shown":false}');
});

test('storage that cannot be used leaves the switch working for this run', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
  await expect(setPetShown(false)).resolves.toBeUndefined();
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
  expect(await bootstrapPetPrefs()).toEqual({ shown: true });
});

test('a start still on record at launch turns the dog off', () => {
  expect(atLaunch({ shown: true }, true)).toEqual({ shown: false, stopped: 'new' });
  expect(atLaunch({ shown: false }, true)).toEqual({ shown: false, stopped: 'new' });
  expect(atLaunch({ shown: true }, false)).toEqual({ shown: true });
});

test('a launch after a crash while drawing: off, stored, and the record cleared', async () => {
  const view = {};
  await petDrawStarts(view);
  expect(await bootstrapPetPrefs()).toEqual({ shown: false, stopped: 'new' });
  expect(await SecureStore.getItemAsync(PET_PREFS_KEY)).toBe('{"shown":false,"stopped":"new"}');
  expect(await SecureStore.getItemAsync(PET_START_KEY)).toBeNull();
  expect(await bootstrapPetPrefs()).toEqual({ shown: false, stopped: 'new' });
});

test('off could not be stored: the record stays, so the next launch does not draw either', async () => {
  await petDrawStarts({});
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
  expect(await bootstrapPetPrefs()).toEqual({ shown: false, stopped: 'new' });
  expect(await SecureStore.getItemAsync(PET_START_KEY)).toBe('1');
  expect(await bootstrapPetPrefs()).toEqual({ shown: false, stopped: 'new' });
  expect(await SecureStore.getItemAsync(PET_START_KEY)).toBeNull();
});

test('a normal start is put on record and cleared; with two views, by the last', async () => {
  const [one, two] = [{}, {}];
  await petDrawStarts(one);
  await petDrawStarts(two);
  await petDrawSurvived(one);
  expect(await SecureStore.getItemAsync(PET_START_KEY)).toBe('1');
  await petDrawSurvived(two);
  expect(await SecureStore.getItemAsync(PET_START_KEY)).toBeNull();
  expect(await bootstrapPetPrefs()).toEqual({ shown: true });
});
