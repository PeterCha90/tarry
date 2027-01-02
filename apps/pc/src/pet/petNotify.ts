import { emitTo, listen } from '@tauri-apps/api/event';

const WINDOW = 'pet-spike';
const EVENT = 'pet-notify';

/**
 * Makes the dog sit and bark a few times. For any window of the app, and nothing calls it yet: it is meant for the
 * moment a notification is shown.
 */
export const notifyPet = (): Promise<void> => emitTo(WINDOW, EVENT);

/** In the window of the dog. Returns how to stop listening. */
export function onPetNotify(bark: () => void): () => void {
  const stop = listen(EVENT, bark);
  stop.catch((e: unknown) => console.error('the pet cannot hear notifications', e));
  return () => void stop.then((off) => off()).catch(() => {});
}
