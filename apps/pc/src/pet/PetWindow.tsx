/**
 * The page of the dog's window (`pet.html`, made by `pet_open`). It hears from Tarry how the dog looks, tells it that
 * it is ready, and keeps the work area up to date.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { PetDog } from './PetDog';
import { FIRST_LOOK, PET_DID_EVENT, PET_LOOK_EVENT, readLook, type PetDid } from './petMessages';
import { watchArea } from './watchArea';
import type { PetArea } from './workArea';

export function PetWindow() {
  const [look, setLook] = useState(FIRST_LOOK);
  const [area, setArea] = useState<PetArea | null>(null);

  useEffect(() => watchArea(() => invoke<PetArea>('pet_area'), setArea), []);
  useEffect(() => {
    let gone = false;
    const stop = listen(PET_LOOK_EVENT, (event) => setLook(readLook(event.payload)));
    // Only once it can hear: Tarry answers `ready` with a look.
    stop
      .then(() => (gone ? undefined : emitTo('main', PET_DID_EVENT, 'ready' satisfies PetDid)))
      .catch((e: unknown) => console.error('the pet cannot talk to Tarry', e));
    return () => {
      gone = true;
      void stop.then((off) => off()).catch(() => {});
    };
  }, []);

  return area && <PetDog area={area} look={look} />;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<PetWindow />);
