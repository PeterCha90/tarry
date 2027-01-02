/** The dog's menu and its play actions, for the two places it lives: the walk above the tabs and its home. */
import { useCallback, useRef, useState } from 'react';
import { haptic } from '@/native/haptics';
import { appStateStore, refreshPetDay, updatePetHome } from '@/state/app';
import type { DogPlay, PlayEvent } from './dogPlay';
import { feed, feedChoice, giveTreat, play, type PetHome } from './homeRules';

/** `leaving`: the dog is on its way back and the picture is still play mode's. */
export type PlayMode = 'off' | 'on' | 'leaving';

export function usePetPlay() {
  const dog = useRef<DogPlay | null>(null);
  /** A dog is on the screen: there is something to touch, feed and play with. */
  const [drawn, setDrawn] = useState(false);
  const [mode, setMode] = useState<PlayMode>('off');
  /** Where across the dog's view the open menu points, in points; null while it is closed. */
  const [menu, setMenu] = useState<number | null>(null);

  const attach = useCallback((next: DogPlay | null) => {
    dog.current = next;
    setDrawn(next !== null);
    if (next) return;
    setMode('off');
    setMenu(null);
  }, []);

  const onEvent = useCallback((event: PlayEvent) => {
    if (event === 'fetched') updatePetHome(play);
    else setMode('off');
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);
  const cancel = useCallback(() => dog.current?.cancel(), []);

  const openMenu = useCallback((at: number) => {
    // not before the dog is drawn: there is nothing it could do
    if (!dog.current) return;
    dog.current.cancel();
    // the menu shows what can be given today
    refreshPetDay();
    haptic.light();
    setMenu(at);
  }, []);

  /** Tosses a treat and counts it; without a choice, what "Feed" in the menu spends. */
  const toss = useCallback((choice?: 'meal' | 'treat') => {
    setMenu(null);
    refreshPetDay();
    const home: PetHome = appStateStore.getSnapshot().petHome;
    const kind = choice ?? feedChoice(home);
    if (!kind || !dog.current?.toss()) return;
    updatePetHome(kind === 'meal' ? feed : giveTreat);
  }, []);

  const startPlay = useCallback(() => {
    setMenu(null);
    if (dog.current?.enterPlay()) setMode('on');
  }, []);

  const stopPlay = useCallback((immediately = false) => {
    setMode((now) => (now === 'off' ? 'off' : 'leaving'));
    // says `left`, at once or when the dog is back
    dog.current?.leavePlay(immediately);
  }, []);

  /** Everything ends: the menu, play mode and what is under way. */
  const interrupt = useCallback(
    (immediately = false) => {
      setMenu(null);
      stopPlay(immediately);
      cancel();
    },
    [stopPlay, cancel],
  );

  return { dog, drawn, mode, menu, attach, onEvent, openMenu, closeMenu, toss, startPlay, stopPlay, cancel, interrupt };
}
