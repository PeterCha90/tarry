/** Development only: the 3D dog in the walking window. The walker moves it, `behavior3d` says what it does. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dog3D } from '@tarry/pet/dog3d';
import { startAttention, stepAttention } from './attention';
import { directDog, isWalking, pickRest, TIMING, type Rest } from './behavior3d';
import { growthScale, growthStage } from './growth';
import type { DogModel } from './dogModels';
import type { DogView } from './dogView';
import { Pet3DCanvas } from './Pet3DCanvas';
import { createWindowPlacer } from './placeWindow';
import { watchPointer } from './pointer';
import { ADULT_WIDTH, MAX_STEP, startWalking, stepWalker } from './walker';
import type { WorkArea } from './workArea';

/** The window is a square this wide (see `pet_spike_open`). */
const SIZE = ADULT_WIDTH;

export function PetSpike3D({ area, cycle, model }: { area: WorkArea; cycle: boolean; model: DogModel }) {
  const [placer] = useState(createWindowPlacer);
  const pointer = useRef<ReturnType<typeof watchPointer> | null>(null);
  const state = useRef({
    walker: { ...startWalking((area.width - SIZE) / 2, Math.random), untilGlance: Infinity },
    attention: startAttention(),
    rest: null as Rest | null,
    seconds: 0,
  });

  useEffect(() => {
    const watch = watchPointer(() => placer.at);
    pointer.current = watch;
    return () => watch.stop();
  }, [placer]);

  const onFrame = useCallback(
    (dog: Dog3D, seconds: number, view: DogView) => {
      const s = state.current;
      const dt = Math.min(seconds, MAX_STEP);
      s.seconds += dt;
      const scale = cycle ? growthScale(growthStage(s.seconds)) : 1;
      if (dog.root.scale.x !== scale) {
        // It grows around its middle, not from its left edge.
        s.walker = { ...s.walker, x: s.walker.x + (SIZE * (dog.root.scale.x - scale)) / 2 };
        dog.root.scale.setScalar(scale);
      }
      const width = SIZE * scale;
      const unit = view.unit * scale;

      const before = s.walker;
      // It glances at the owner with its head, so it does not have to stop for that.
      let next = { ...stepWalker(before, dt, area, { width, pace: dog.walkSpeed * unit, timing: TIMING }, Math.random), untilGlance: Infinity };
      if (next.phase === 'looking' && before.phase !== 'looking' && next.stop === 'rest') {
        s.rest = pickRest(Math.random);
        next = { ...next, duration: s.rest.seconds };
      } else if (next.phase !== 'looking') s.rest = null;
      s.walker = next;

      const { heading, action } = directDog(next, s.rest);
      // The very distance the window moves, so that the paws stay where they are.
      dog.setTravel(dt ? Math.abs(next.x - before.x) / unit / dt : 0, (next.dir * Math.PI) / 2);
      // A spin ends by itself. Asking again would start the next one.
      if (action !== 'spin' || before.phase !== 'looking') dog.setAction(action);
      dog.setHeading(heading, s.seconds === dt);

      const at = pointer.current?.read() ?? null;
      const distance = at && Math.hypot(at.x - SIZE / 2, at.y - SIZE / 2);
      s.attention = stepAttention(s.attention, dt, { walking: isWalking(next.phase), pointer: distance }, Math.random);
      const { gaze } = s.attention;
      dog.lookAt(gaze === 'pointer' && at ? view.pointAt(at.x, at.y) : gaze === 'owner' ? view.owner : null);
      dog.update(dt);
      placer.place(area.x + next.x - (SIZE - width) / 2, area.y + area.height - SIZE);
    },
    [area, cycle, placer],
  );

  return <Pet3DCanvas size={SIZE} model={model} onFrame={onFrame} />;
}
