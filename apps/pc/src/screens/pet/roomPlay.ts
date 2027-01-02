/**
 * What is done with the dog in its room: a treat that is tossed and caught, and a boomerang that is thrown and
 * fetched. One at a time, and while one goes on its `update` is what moves the dog. No React and no window here.
 */
import { createFetch, createTreatToss, type Fetch, type TreatToss } from '@tarry/pet/dog3d';
import type { DogRig } from '../../pet/Pet3DCanvas';

export interface RoomPlay {
  /** Tosses a treat. False when the dog is busy. */
  toss(): boolean;
  /** Throws the boomerang to one side. False when the dog is busy. */
  throwBoomerang(): boolean;
  /** One frame. False when nothing goes on, and the caller has to move the dog. */
  update(dt: number): boolean;
  /** Gives up what goes on, and takes away what was thrown. Nothing is told of. */
  cancel(): void;
}

/** How hard it is thrown, in units per second for a grown dog. */
const THROW = { across: 1.9, up: 3.4, away: -0.5 };
/** It comes down this far inside the room's sides, in px. */
const EDGE = 60;

export function createRoomPlay(rig: DogRig, onEvent: (event: 'fed' | 'fetched') => void): RoomPlay {
  let toss: TreatToss | null = null;
  let fetch: Fetch | null = null;
  /** The boomerang the dog has put down, which lies until the next throw. */
  let lying: Fetch | null = null;
  let side: 1 | -1 = 1;

  const remove = (gone: TreatToss | Fetch) => {
    rig.scene.remove(gone.object);
    gone.dispose();
  };
  const busy = () => toss !== null || fetch !== null;

  return {
    toss() {
      if (busy()) return false;
      const { dog, view } = rig;
      const size = dog.root.scale.x;
      const { x, y } = dog.root.position;
      toss = createTreatToss(dog, { from: { x: x + 2.4 * size, y: y + 1.3 * size, z: 1.2 * size }, owner: view.owner });
      rig.scene.add(toss.object);
      return true;
    },
    throwBoomerang() {
      if (busy()) return false;
      if (lying) remove(lying);
      lying = null;
      const { dog } = rig;
      const size = dog.root.scale.x;
      const ground = dog.root.position.y;
      const z = dog.groundReach * size;
      // as far to each side as the room shows: the camera looks at the middle of it
      const half = Math.abs(rig.atDepth(EDGE, 0, 0).x);
      fetch = createFetch(dog, {
        origin: { x: -side * 0.4 * size, y: ground + 0.5 * size, z },
        velocity: { x: side * THROW.across * size, y: THROW.up * size, z: THROW.away * size },
        bounds: { minX: -half, maxX: half, minZ: -0.8, maxZ: z },
        drop: { x: 0, z },
        owner: { x: 0, y: ground + 1.6 * dog.size.height * size, z: z + 3 },
      });
      side = side === 1 ? -1 : 1;
      rig.scene.add(fetch.object);
      return true;
    },
    update(dt) {
      if (toss) {
        toss.update(dt);
        if (toss.finished) {
          remove(toss);
          toss = null;
          onEvent('fed');
        }
        return true;
      }
      if (fetch) {
        fetch.update(dt);
        if (fetch.finished) {
          lying = fetch;
          fetch = null;
          onEvent('fetched');
        }
        return true;
      }
      return false;
    },
    cancel() {
      for (const gone of [toss, fetch]) {
        if (!gone) continue;
        gone.cancel();
        remove(gone);
      }
      if (lying) remove(lying);
      toss = null;
      fetch = null;
      lying = null;
    },
  };
}
