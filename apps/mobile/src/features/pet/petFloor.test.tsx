import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { act, screen } from '@testing-library/react-native';
import { Keyboard, StyleSheet, View } from 'react-native';
import { setPetFailed } from '@/state/app';
import { renderScreen } from '@/test/utils';
import { Pet3DGLView } from './Pet3DGLView';
import { DOG_FLOOR, DOG_TABS } from './petFloor';
import { resetPetPrefs, setPetShown } from './petPrefs';
import { PetScene } from './PetScene';

// a GL view that gets its context at once, and a model that cannot be read
jest.mock('expo-gl', () => {
  const React = require('react');
  return {
    GLView: ({ onContextCreate }: { onContextCreate: (gl: unknown) => void }) => {
      React.useEffect(() => onContextCreate({}), []);
      return null;
    },
  };
});
jest.mock('./loadDog', () => ({ loadDog: () => Promise.reject(new Error('no model')) }));

/** The listeners the scene put on the keyboard, by event. */
let listeners: Record<string, () => void>;

beforeEach(() => {
  listeners = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: () => void) => {
    listeners[event] = listener;
    return { remove: () => undefined };
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

const show = (tab: string, prepare?: () => void) =>
  renderScreen(
    <PetScene tab={tab}>
      <View testID="content" />
    </PetScene>,
    {},
    prepare,
  );
const scene = () => StyleSheet.flatten(screen.getByTestId('pet-scene').props.style) as { flex: number; paddingBottom: number };

test('the floor is the height of the dog\'s target, on four tabs', () => {
  expect(DOG_FLOOR).toBe(72);
  expect([...DOG_TABS].sort()).toEqual(['archive', 'bookmark', 'calendar', 'todo']);
});

test.each(['todo', 'bookmark', 'calendar', 'archive'])('nothing in the %s tab reaches under the dog', async (tab) => {
  resetPetPrefs({ shown: true });
  await show(tab);
  expect(scene()).toMatchObject({ flex: 1, paddingBottom: 72 });
  expect(screen.getByTestId('content')).toBeOnTheScreen();
});

test.each(['index', 'settings'])('the %s tab keeps its height', async (tab) => {
  await show(tab);
  expect(scene()).toMatchObject({ flex: 1, paddingBottom: 0 });
});

it('gives the room back while the keyboard is up', async () => {
  await show('archive');
  await act(async () => listeners.keyboardWillShow!());
  expect(scene().paddingBottom).toBe(0);
  await act(async () => listeners.keyboardWillHide!());
  expect(scene().paddingBottom).toBe(72);
});

it('takes no room when it is first shown while the keyboard is already up', async () => {
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
  await show('archive');
  expect(scene().paddingBottom).toBe(0);
});

it('gives the room back when the dog could not be drawn', async () => {
  await show('todo');
  await act(async () => setPetFailed(true));
  expect(scene().paddingBottom).toBe(0);
  await act(async () => setPetFailed(false));
  expect(scene().paddingBottom).toBe(72);
});

it('a dog that cannot be drawn says so to the floor', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  await renderScreen(
    <>
      <PetScene tab="todo">
        <View />
      </PetScene>
      <Pet3DGLView />
    </>,
  );
  await act(async () => {});
  expect(scene().paddingBottom).toBe(0);
});

it('off: no floor, and the switch moves it without a restart', async () => {
  await show('todo', () => resetPetPrefs({ shown: false }));
  expect(scene().paddingBottom).toBe(0);
  await act(async () => setPetShown(true));
  expect(scene().paddingBottom).toBe(72);
});

it('the old room under the lists is gone from the whole app', () => {
  const src = join(__dirname, '..', '..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
  expect(files.length).toBeGreaterThan(50);
  // put together here so that this file does not match itself
  const old = new RegExp(['useDog' + 'Clearance', 'DOG_' + 'CLEARANCE'].join('|'));
  expect(files.filter((f) => old.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
});

it('a switched-off phone can wrap its tabs without loading three.js', () => {
  for (const file of ['petFloor.ts', 'petPrefs.ts', 'PetScene.tsx']) {
    const source = readFileSync(join(__dirname, file), 'utf8');
    expect(source).not.toMatch(/three|dogStage|Pet3DGLView|PetWalkStrip'|@tarry\/pet/);
  }
});
