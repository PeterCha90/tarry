/** Keeps the puppy's day current while a place it lives in is up: on mount, and when the app comes to the front. */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { refreshPetDay } from '@/state/app';

export function usePetDay() {
  useEffect(() => {
    refreshPetDay();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshPetDay();
    });
    return () => subscription.remove();
  }, []);
}
