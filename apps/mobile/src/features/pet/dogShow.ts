/** What the 3D puppy does on its own and when it is told to. The moving itself is the shared `createDog3D`; this only tells it. */
import type { Dog3D } from '@tarry/pet/dog3d';

export const COMMANDS = ['auto', 'idle', 'walk', 'spin', 'sit', 'lie', 'happy'] as const;
export type Command = (typeof COMMANDS)[number];
export type Step = Exclude<Command, 'auto'>;

/** The round `auto` goes through, in seconds. */
export const ROUND: readonly (readonly [Step, number])[] = [
  ['idle', 5],
  ['walk', 10],
  ['idle', 2],
  ['spin', 3],
  ['sit', 5],
  ['lie', 6],
  ['happy', 4],
];

/** Which way it faces in each step, as a heading (0 is toward the viewer). Walking and spinning set their own. */
const FACING: Partial<Record<Step, number>> = { idle: 0, sit: Math.PI / 6, lie: Math.PI / 4, happy: 0 };

type Point = { x: number; y: number; z: number };

/**
 * `owner` is where the viewer's eyes are and `reach` how far to either side the dog walks before it turns back,
 * both in the dog's units, in the scene the dog's root stands in.
 */
export function createDogShow(dog: Dog3D, owner: Point, reach: number, onStep?: (step: Step) => void) {
  let command: Command = 'auto';
  let step: Step | undefined;
  let round = 0;
  let spent = 0;
  let side = 1;

  const begin = (next: Step) => {
    step = next;
    dog.setAction(next);
    const facing = next === 'walk' ? (side * Math.PI) / 2 : FACING[next];
    if (facing !== undefined) dog.setHeading(facing);
    onStep?.(next);
  };

  return {
    set(next: Command) {
      if (next === command) return;
      command = next;
      round = 0;
      spent = 0;
    },
    update(dtSeconds: number) {
      // the dog moves at most a tenth of a second per update; the ground under it must not move further
      const dt = Math.min(0.1, Math.max(0, dtSeconds));
      let wanted: Step;
      if (command === 'auto') {
        spent += dt;
        if (spent >= ROUND[round]![1]) {
          spent = 0;
          round = (round + 1) % ROUND.length;
        }
        wanted = ROUND[round]![0];
      } else wanted = command;
      if (wanted !== step) begin(wanted);

      const { position } = dog.root;
      if (step === 'walk' && position.x * side > reach) {
        side = -side;
        dog.setHeading((side * Math.PI) / 2);
      }
      // only sideways: toward and away from the viewer it stays where it is
      position.x += dog.groundSpeed * dog.root.scale.x * Math.sin(dog.travelDirection) * dt;
      dog.lookAt(step === 'walk' ? null : { x: owner.x - position.x, y: owner.y, z: owner.z - position.z });
      dog.update(dt);
    },
  };
}
