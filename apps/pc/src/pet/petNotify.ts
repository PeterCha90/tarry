import { listen } from '@tauri-apps/api/event';

const EVENT = 'pet-notify';

/**
 * In the window of the dog: `pet-notify` makes it sit and bark a few times. Nothing sends it yet: it is meant for the
 * moment a notification is shown. Returns how to stop listening.
 */
export function onPetNotify(bark: () => void): () => void {
  const stop = listen(EVENT, bark);
  stop.catch((e: unknown) => console.error('the pet cannot hear notifications', e));
  return () => void stop.then((off) => off()).catch(() => {});
}
