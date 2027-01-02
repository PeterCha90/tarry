import { act, renderHook } from '@testing-library/react-native';
import { useAuth } from '@/data/hooks';
import { resetPetPrefs, usePetPrefs } from '@/features/pet/petPrefs';
import { renderScreen } from '@/test/utils';
import { appStateStore, ownPetHome, resetAppState, setPetFailed, updatePetHome, usePetOwner } from './app';

const home = () => appStateStore.getSnapshot().petHome;

beforeEach(() => resetAppState());

test('the same user keeps the puppy, also when signing in again; another gets a new one', () => {
  ownPetHome('one');
  updatePetHome((h) => ({ ...h, treats: 1 }));
  ownPetHome('one');
  expect(home().treats).toBe(1);
  ownPetHome('two');
  expect(home().treats).toBe(3);
});

test('whoever is signed in owns the puppy', async () => {
  let signOut: () => Promise<void> = async () => undefined;
  function Over() {
    usePetOwner();
    signOut = useAuth().signOut;
    return null;
  }
  await renderScreen(<Over />);
  const owner = appStateStore.getSnapshot().petOwner;
  expect(owner).toEqual(expect.any(String));
  // an ended session alone changes nothing: the same user may be back
  await act(async () => updatePetHome((h) => ({ ...h, treats: 1 })));
  await act(async () => signOut());
  expect(appStateStore.getSnapshot().petOwner).toBe(owner);
  expect(home().treats).toBe(1);
});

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
