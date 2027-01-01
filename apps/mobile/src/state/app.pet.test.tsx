import { act } from '@testing-library/react-native';
import { useAuth } from '@/data/hooks';
import { renderScreen } from '@/test/utils';
import { appStateStore, ownPetHome, resetAppState, updatePetHome, usePetOwner } from './app';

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
