/** The dog's menu and its play actions, for the two places it lives: the walk above the tabs and its home. */
import { useCallback, useRef, useState } from 'react';
import { feedChoice, petView, type PetAction } from '@tarry/shared';
import { usePorts } from '@/data/provider';
import { haptic } from '@/native/haptics';
import { useToast } from '@/ui/Toast';
import type { DogPlay, PlayEvent } from './dogPlay';

/** `leaving`: the dog is on its way back and the picture is still play mode's. */
export type PlayMode = 'off' | 'on' | 'leaving';

export function usePetPlay() {
  const { pet } = usePorts();
  const toast = useToast();
  /** Counts one act of care; a refusal is said, as the dog has already been seen to do it. */
  const care = useCallback(
    async (action: PetAction) => {
      const res = await pet.care(action);
      if (!res.ok) toast.show({ message: res.error, tone: 'warning' });
    },
    [pet, toast],
  );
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
    if (event === 'fetched') void care('play');
    else setMode('off');
  }, [care]);

  const closeMenu = useCallback(() => setMenu(null), []);
  const cancel = useCallback(() => dog.current?.cancel(), []);

  const openMenu = useCallback((at: number) => {
    // not before the dog is drawn: there is nothing it could do
    if (!dog.current) return;
    dog.current.cancel();
    haptic.light();
    setMenu(at);
  }, []);

  /** Tosses a treat and counts it; without a choice, what "Feed" in the menu spends. */
  const toss = useCallback(
    (choice?: 'feed' | 'treat') => {
      setMenu(null);
      const { record, online } = pet.state.getSnapshot();
      if (!record || !online) return;
      // as the day stands at this moment, which may be past midnight
      const kind = choice ?? feedChoice(petView(record, new Date()));
      if (!kind || !dog.current?.toss()) return;
      void care(kind);
    },
    [pet, care],
  );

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
