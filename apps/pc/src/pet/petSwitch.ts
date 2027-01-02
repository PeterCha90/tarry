/**
 * The switch "show the puppy on the desktop". One value that every screen and the dog's window see, kept on this PC:
 * it stays over a restart and a sign-out.
 */
import type { Store } from '../data/ports';

export const PET_SWITCH_KEY = 'tarry.pet.desktop';

/** Where the dog is out until the person says otherwise. Windows waits until it has been seen on a real PC. */
export const PET_DEFAULT_ON = { macos: true, windows: false } as const;

/** What counts while nothing is stored: off until the platform is known. */
let byDefault = false;
/** What could not be stored, for as long as Tarry runs. */
let unsaved: boolean | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setPetDefault(on: boolean): void {
  byDefault = on;
  emit();
}

export const petSwitch: Store<boolean> & { set(on: boolean): void } = {
  getSnapshot() {
    if (unsaved !== null) return unsaved;
    try {
      const stored = localStorage.getItem(PET_SWITCH_KEY);
      // anything else is as good as nothing
      return stored === '1' ? true : stored === '0' ? false : byDefault;
    } catch {
      return byDefault;
    }
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  set(on) {
    try {
      localStorage.setItem(PET_SWITCH_KEY, on ? '1' : '0');
      unsaved = null;
    } catch {
      unsaved = on;
    }
    emit();
  },
};
