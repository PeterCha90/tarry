/**
 * The page of the dog's window (`pet.html`, made by `pet_open`). It hears from Tarry how the dog looks, tells it that
 * it is ready, and keeps the work area up to date.
 */
import { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { createClickThrough } from './clickThrough';
import { PetDog } from './PetDog';
import { FIRST_LOOK, PET_DID_EVENT, PET_LOOK_EVENT, readLook, type PetDid } from './petMessages';
import { watchArea } from './watchArea';
import type { PetArea } from './workArea';

/** An error in drawing the dog or in setting it up takes it away, and is passed on. */
class Guard extends Component<{ onError: (error: unknown) => void; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  override render() {
    return this.state.broken ? null : this.props.children;
  }
}

export function PetWindow() {
  const [look, setLook] = useState(FIRST_LOOK);
  const [area, setArea] = useState<PetArea | null>(null);
  const [failed, setFailed] = useState(false);
  /** Whatever fails, and however often, the dog is taken away once and Tarry is told once. */
  const fail = useCallback((error: unknown) => {
    console.error('the pet cannot be shown', error);
    setFailed(true);
  }, []);
  const [clickThrough] = useState(() => createClickThrough(fail));
  // The window is always on top: from the start, and whenever there is no dog, it must not be in the way.
  useEffect(() => clickThrough.set(true), [clickThrough]);
  useEffect(() => {
    if (!failed) return;
    clickThrough.set(true);
    void emitTo('main', PET_DID_EVENT, 'failed' satisfies PetDid).catch((e: unknown) => console.error('the pet cannot talk to Tarry', e));
  }, [failed, clickThrough]);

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

  if (!area || failed) return null;
  return (
    <Guard onError={fail}>
      <PetDog area={area} look={look} clickThrough={clickThrough} onFail={fail} />
    </Guard>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<PetWindow />);
