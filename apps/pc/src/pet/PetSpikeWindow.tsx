/**
 * Development only: the puppy walking along the bottom of the screen, in the window that the debug command
 * `pet_spike_open` makes. It shows the 3D dog (`?model=v1` for the first model), and the drawn one with `?pet=2d`. `?cycle=1` goes through the
 * growth stages, since the window never gets the keyboard.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { PetPlayer } from '@tarry/pet';
import atlas from '@tarry/pet/assets/puppy.atlas?raw';
import skeleton from '@tarry/pet/assets/puppy.json?raw';
import { growthStage } from './growth';
import { baseZoom, PetCanvas } from './PetCanvas';
import { PetSpike3D } from './PetSpike3D';
import { createWindowPlacer } from './placeWindow';
import { strideSpeed, walkPace, walkRate } from './stride';
import { frontScale } from './turn';
import { ADULT_WIDTH, MAX_STEP, startWalking, stepWalker, type WalkerPhase } from './walker';
import type { WorkArea } from './workArea';

/** The window is a square this wide (see `pet_spike_open`). */
const SIZE = ADULT_WIDTH;
const CROSSFADE = 0.2;

const animationOf = (phase: WalkerPhase) =>
  phase === 'walking' || phase === 'slowing' || phase === 'starting' ? 'walk' : 'idle';

function PetSpike2D({ area, cycle }: { area: WorkArea; cycle: boolean }) {
  const [player] = useState(() => PetPlayer.load({ skeleton, atlas }, { skin: 'dog-03', growth: 1 }));
  // A second puppy that is never drawn, to measure the walk on.
  const [scratch] = useState(() => PetPlayer.load({ skeleton, atlas }, { skin: 'dog-03', growth: 1 }));
  const [facing, setFacing] = useState(1);
  const [breath, setBreath] = useState(1);

  useEffect(() => {
    const placer = createWindowPlacer();
    let walker = startWalking((area.width - SIZE) / 2, Math.random);
    let growth = 1;
    let stride = strideSpeed(scratch, growth);
    let start = NaN;
    let last = NaN;
    let frame = 0;
    player.play(animationOf(walker.phase), true);

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (Number.isNaN(start)) start = last = now;
      const dt = Math.min((now - last) / 1000, MAX_STEP);
      last = now;

      if (cycle) {
        const before = player.scale;
        growth = growthStage((now - start) / 1000);
        player.setGrowth(growth);
        if (player.scale !== before) stride = strideSpeed(scratch, growth);
        // grows around its middle, not from its left edge
        walker = { ...walker, x: walker.x + (SIZE * (before - player.scale)) / 2 };
      }

      const petWidth = SIZE * player.scale;
      const zoom = baseZoom(SIZE) * player.scale;
      const pace = walkPace(stride, zoom);
      const next = stepWalker(walker, dt, area, { width: petWidth, pace }, Math.random);
      const animation = animationOf(next.phase);
      if (animation !== animationOf(walker.phase)) player.play(animation, true, CROSSFADE);
      walker = next;
      setFacing(walker.facing);
      setBreath(frontScale(walker));
      // The legs keep pace with the window, or the feet would slide.
      player.update(animation === 'walk' ? dt * walkRate(walker.speed, pace, stride, zoom) : dt);

      // The dog is in the middle of the window.
      placer.place(area.x + walker.x - (SIZE - petWidth) / 2, area.y + area.height - SIZE);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [player, scratch, area, cycle]);

  return <PetCanvas player={player} width={SIZE} height={SIZE} facing={facing} frontScale={breath} />;
}

const area = await invoke<WorkArea>('pet_spike_open');
const query = new URLSearchParams(window.location.search);
const cycle = query.get('cycle') === '1';
createRoot(document.getElementById('root')!).render(
  query.get('pet') === '2d' ? (
    <PetSpike2D area={area} cycle={cycle} />
  ) : (
    <PetSpike3D area={area} cycle={cycle} model={query.get('model') === 'v1' ? 'v1' : 'v2'} />
  ),
);
