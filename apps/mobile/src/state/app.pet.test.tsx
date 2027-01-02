import { act, renderHook } from '@testing-library/react-native';
import { resetPetPrefs, usePetPrefs } from '@/features/pet/petPrefs';
import { appStateStore, resetAppState, setPetFailed } from './app';

beforeEach(() => resetAppState());

test('signing out keeps the switch: it is the phone\'s, not the session\'s', async () => {
  resetPetPrefs({ shown: false });
  const { result } = await renderHook(() => usePetPrefs());
  await act(async () => resetAppState());
  expect(result.current.shown).toBe(false);
});

test('a failed drawing is forgotten with the rest of the session\'s state', () => {
  setPetFailed(true);
  expect(appStateStore.getSnapshot().petFailed).toBe(true);
  resetAppState();
  expect(appStateStore.getSnapshot().petFailed).toBe(false);
});
