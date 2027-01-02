import * as SecureStore from 'expo-secure-store';
import { bootstrapPetPrefs, DEFAULT_PET_PREFS, parsePetPrefs, PET_DEFAULT_ON, PET_PREFS_KEY, resetPetPrefs, setPetShown } from './petPrefs';

beforeEach(async () => {
  await SecureStore.deleteItemAsync(PET_PREFS_KEY);
  resetPetPrefs();
});

test('the dog is shown until the switch has been touched', async () => {
  expect(PET_PREFS_KEY).toBe('tarry.pet.prefs');
  expect(PET_DEFAULT_ON).toBe(true);
  expect(DEFAULT_PET_PREFS).toEqual({ shown: true });
  expect(parsePetPrefs(null)).toEqual({ shown: true });
  expect(await bootstrapPetPrefs()).toEqual({ shown: true });
});

test.each([
  ['{"shown":true}', true],
  ['{"shown":false}', false],
  // unreadable: as if never written
  ['x', true],
  ['null', true],
  ['{}', true],
  ['{"shown":"no"}', true],
])('stored %s reads as shown: %s', (raw, shown) => {
  expect(parsePetPrefs(raw)).toEqual({ shown });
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
