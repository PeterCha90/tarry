import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createStore } from '@/data/store';

/**
 * Whether the dog is shown on this phone. It belongs to the device, not to the account: it survives a restart and
 * signing out.
 */
export interface PetPrefs {
  shown: boolean;
  /**
   * The app closed while the dog was being drawn: it is drawn nowhere until the switch is turned on by hand. `new`
   * until Settings has said so.
   */
  stopped?: 'new' | 'seen';
}

export const PET_PREFS_KEY = 'tarry.pet.prefs';
/** On while a dog's drawing is starting; still there at launch, that start did not survive. */
export const PET_START_KEY = 'tarry.pet.starting';

/**
 * Only while the switch has never been touched; what the user set always wins. Off on Android until the 3D dog has
 * been seen running there.
 */
export const petDefaultOn = (): boolean => Platform.OS === 'ios';

const defaults = (): PetPrefs => ({ shown: petDefaultOn() });

const prefsStore = createStore<PetPrefs>(defaults());

/** Anything unreadable counts as never written. */
export function parsePetPrefs(raw: string | null): PetPrefs {
  if (!raw) return defaults();
  try {
    const { shown, stopped } = (JSON.parse(raw) ?? {}) as Partial<PetPrefs>;
    if (typeof shown !== 'boolean') return defaults();
    return !shown && (stopped === 'new' || stopped === 'seen') ? { shown, stopped } : { shown };
  } catch {
    return defaults();
  }
}

/** What holds from this launch on: a start still on record means the app went down with it. */
export const atLaunch = (stored: PetPrefs, startOnRecord: boolean): PetPrefs => (startOnRecord ? { shown: false, stopped: 'new' } : stored);

/** Load at startup (before the first screen), so the tabs never change height once they are drawn. */
export async function bootstrapPetPrefs(): Promise<PetPrefs> {
  let prefs = defaults();
  let crashed = false;
  try {
    prefs = parsePetPrefs(await SecureStore.getItemAsync(PET_PREFS_KEY));
    crashed = (await SecureStore.getItemAsync(PET_START_KEY)) !== null;
  } catch {
    // unreadable storage: fall back to the default
  }
  prefs = atLaunch(prefs, crashed);
  prefsStore.set(prefs);
  if (crashed) {
    // the switch first: should this be cut short, the record is still there
    await save();
    await queue(() => SecureStore.deleteItemAsync(PET_START_KEY));
  }
  return prefs;
}

// Writes run one after another, so quick taps cannot land out of order. One that fails costs only itself.
let writing: Promise<void> = Promise.resolve();
const queue = (write: () => Promise<void>): Promise<void> => (writing = writing.then(write).catch(() => undefined));
/** Saves the newest value. */
const save = () => queue(() => SecureStore.setItemAsync(PET_PREFS_KEY, JSON.stringify(prefsStore.getSnapshot())));

/** The user turned the switch: apply it and remember it on this device. */
export function setPetShown(shown: boolean): Promise<void> {
  prefsStore.set({ shown });
  return save();
}

/** Settings has said why the dog is off. */
export function markPetNoticeSeen(): void {
  if (prefsStore.getSnapshot().stopped !== 'new') return;
  prefsStore.set({ shown: false, stopped: 'seen' });
  void save();
}

// The views whose first frame is still to come. A crash in native code cannot be caught, only seen at the next launch.
const starting = new Set<object>();

/** Before a GL view is mounted; wait for it, so that the record is written before anything can crash. */
export function petDrawStarts(view: object): Promise<void> {
  starting.add(view);
  return queue(() => SecureStore.setItemAsync(PET_START_KEY, '1'));
}

/** The view drew, failed in a way the app saw, or went away or out of sight before it could draw. */
export function petDrawSurvived(view: object): Promise<void> {
  if (!starting.delete(view) || starting.size > 0) return writing;
  return queue(() => SecureStore.deleteItemAsync(PET_START_KEY));
}

export function usePetPrefs(): PetPrefs {
  return useSyncExternalStore(prefsStore.subscribe, prefsStore.getSnapshot, prefsStore.getSnapshot);
}

/** Test helper. */
export function resetPetPrefs(prefs: PetPrefs = defaults()): void {
  prefsStore.set(prefs);
  starting.clear();
}
