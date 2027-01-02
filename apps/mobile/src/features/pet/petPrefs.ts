import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { createStore } from '@/data/store';

/**
 * Whether the dog is shown on this phone. It belongs to the device, not to the account: it survives a restart and
 * signing out.
 */
export interface PetPrefs {
  shown: boolean;
}

export const PET_PREFS_KEY = 'tarry.pet.prefs';

/** Only while the switch has never been touched; what the user set always wins. */
export const PET_DEFAULT_ON = true;

export const DEFAULT_PET_PREFS: PetPrefs = { shown: PET_DEFAULT_ON };

const prefsStore = createStore<PetPrefs>(DEFAULT_PET_PREFS);

/** Anything unreadable counts as never written. */
export function parsePetPrefs(raw: string | null): PetPrefs {
  if (!raw) return DEFAULT_PET_PREFS;
  try {
    const shown = (JSON.parse(raw) as Partial<PetPrefs> | null)?.shown;
    return typeof shown === 'boolean' ? { shown } : DEFAULT_PET_PREFS;
  } catch {
    return DEFAULT_PET_PREFS;
  }
}

/** Load at startup (before the first screen), so the tabs never change height once they are drawn. */
export async function bootstrapPetPrefs(): Promise<PetPrefs> {
  let prefs = DEFAULT_PET_PREFS;
  try {
    prefs = parsePetPrefs(await SecureStore.getItemAsync(PET_PREFS_KEY));
  } catch {
    // unreadable storage: fall back to the default
  }
  prefsStore.set(prefs);
  return prefs;
}

// Writes run one after another and each saves the newest value, so quick taps cannot land out of order.
let writing: Promise<void> = Promise.resolve();

/** The user turned the switch: apply it and remember it on this device. */
export function setPetShown(shown: boolean): Promise<void> {
  prefsStore.set({ shown });
  writing = writing.then(async () => {
    try {
      await SecureStore.setItemAsync(PET_PREFS_KEY, JSON.stringify(prefsStore.getSnapshot()));
    } catch {
      // not persisted; still applied for this session
    }
  });
  return writing;
}

export function usePetPrefs(): PetPrefs {
  return useSyncExternalStore(prefsStore.subscribe, prefsStore.getSnapshot, prefsStore.getSnapshot);
}

/** Test helper. */
export function resetPetPrefs(prefs: PetPrefs = DEFAULT_PET_PREFS): void {
  prefsStore.set(prefs);
}
