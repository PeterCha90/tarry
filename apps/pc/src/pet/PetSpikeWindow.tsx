/**
 * Development only: the puppy walking along the bottom of the screen, in the window that the debug command
 * `pet_spike_open` makes. `?cycle=1` goes through the growth stages, since the window never gets the keyboard.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { PetPlayer } from '@tarry/pet';
import atlas from '@tarry/pet/assets/puppy.atlas?raw';
import skeleton from '@tarry/pet/assets/puppy.json?raw';
import { baseZoom, PetCanvas, pictureCentre } from './PetCanvas';
import { ADULT_WIDTH, MAX_STEP, stepWalker, WALK_SPEED, type WalkerPhase, type WalkerState } from './walker';

/** The part of the main monitor without the menu bar and the Dock, in logical px. */
interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window is a square this wide (see `pet_spike_open`). */
const SIZE = ADULT_WIDTH;
const CROSSFADE = 0.2;
const GROWTH_STAGES = [0, 0.25, 0.5, 0.75, 1];
const GROWTH_SECONDS = 6;

/** How far the walk animation carries the body at normal speed, in skeleton units per second. */
const strideSpeed = (growth: number) => 220 + 140 * growth;

const animationOf = (phase: WalkerPhase) => (phase === 'standing' || phase === 'turning' ? 'idle' : 'walk');

function PetSpikeWindow({ area, cycle }: { area: WorkArea; cycle: boolean }) {
  const [player] = useState(() => PetPlayer.load({ skeleton, atlas }, { skin: 'dog-03', growth: 1 }));
  const [facing, setFacing] = useState(1);
  // Where the picture is mirrored: the middle of the dog, which is not quite the middle of the canvas.
  const [pivot, setPivot] = useState(SIZE / 2);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let walker: WalkerState = {
      x: (area.width - SIZE) / 2,
      dir: 1,
      facing: 1,
      speed: 1,
      phase: 'walking',
      t: 0,
      duration: 6,
      turn: false,
    };
    let growth = 1;
    let placedAt = NaN;
    let moving = false;
    let start = NaN;
    let last = NaN;
    let frame = 0;
    player.play(animationOf(walker.phase), true);
    player.update(0);
    setPivot(pictureCentre(player, SIZE));

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (Number.isNaN(start)) start = last = now;
      const dt = Math.min((now - last) / 1000, MAX_STEP);
      last = now;

      if (cycle) {
        const before = player.scale;
        growth = GROWTH_STAGES[Math.floor((now - start) / 1000 / GROWTH_SECONDS) % GROWTH_STAGES.length]!;
        player.setGrowth(growth);
        if (player.scale !== before) {
          player.update(0);
          setPivot(pictureCentre(player, SIZE));
        }
        // grows around its middle, not from its left edge
        walker = { ...walker, x: walker.x + (SIZE * (before - player.scale)) / 2 };
      }

      const petWidth = SIZE * player.scale;
      const next = stepWalker(walker, dt, area, petWidth, Math.random);
      const animation = animationOf(next.phase);
      if (animation !== animationOf(walker.phase)) player.play(animation, true, CROSSFADE);
      walker = next;
      setFacing(walker.facing);
      // The legs keep pace with the window, or the feet would slide.
      const walkRate = (walker.speed * WALK_SPEED) / (strideSpeed(growth) * baseZoom(SIZE));
      player.update(animation === 'walk' ? dt * walkRate : dt);

      // The dog is in the middle of the window. macOS puts windows on whole points only, so less is not sent.
      const x = Math.round(area.x + walker.x - (SIZE - petWidth) / 2);
      if (x !== placedAt && !moving) {
        placedAt = x;
        moving = true;
        void appWindow
          .setPosition(new LogicalPosition(x, area.y + area.height - SIZE))
          .catch((e: unknown) => console.error('cannot move the pet window', e))
          .finally(() => (moving = false));
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [player, area, cycle]);

  return <PetCanvas player={player} width={SIZE} height={SIZE} facing={facing} pivot={pivot} />;
}

const area = await invoke<WorkArea>('pet_spike_open');
const cycle = new URLSearchParams(window.location.search).get('cycle') === '1';
createRoot(document.getElementById('root')!).render(<PetSpikeWindow area={area} cycle={cycle} />);
