/**
 * The dog stands only on a floor the tabs leave for it: nothing of the app is drawn there, so it can cover no
 * control. Imports nothing of the dog's drawing, as every tab reads this whether the dog is on or off.
 */
import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useAppState } from '@/state/app';
import { usePetPrefs } from './petPrefs';

/** The height of the dog's touch target, in points. */
export const DOG_FLOOR = 72;

/** `index` is the chat: the dog stays off it, as it would stand over the composer. */
export const DOG_TABS: ReadonlySet<string> = new Set(['todo', 'bookmark', 'calendar', 'archive']);

export function useKeyboardShown(): boolean {
  // a tab may be opened for the first time while the keyboard is already up
  const [shown, setShown] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    // Android has no "will" events
    const when = Platform.OS === 'ios' ? 'Will' : 'Did';
    const subscriptions = [
      Keyboard.addListener(`keyboard${when}Show`, () => setShown(true)),
      Keyboard.addListener(`keyboard${when}Hide`, () => setShown(false)),
    ];
    return () => subscriptions.forEach((s) => s.remove());
  }, []);
  return shown;
}

/**
 * What a tab leaves free at its bottom. It goes by the tab's own route, never by focus, so that a tab does not
 * change size when it is left.
 */
export function usePetFloor(tab: string): number {
  const { shown } = usePetPrefs();
  const { petFailed } = useAppState();
  const keyboard = useKeyboardShown();
  return shown && DOG_TABS.has(tab) && !keyboard && !petFailed ? DOG_FLOOR : 0;
}
