/** The dog in its room: one 3D picture as wide as the room, and what is tossed and thrown in it. */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Dog3D } from '@tarry/pet/dog3d';
import { Pet3DCanvas, type DogRig } from '../../pet/Pet3DCanvas';
import { STAGE_BACK, type CanvasView } from '../../pet/stage';
import { createRoomPlay, type RoomPlay } from './roomPlay';

/** The dog is drawn as large as on the desktop. */
const DOG_SIZE = 170;
export const ROOM_HEIGHT = 300;
/** After play it stays happy this long, and after this long doing nothing it sits down, in seconds. */
const GLAD = 2;
const SITS_AFTER = 8;

/** The room's picture: the camera looks at the middle, and the paws stand a little over the lower edge. */
const roomView = (width: number): CanvasView => ({
  width,
  height: ROOM_HEIGHT,
  principal: { x: width / 2, y: ROOM_HEIGHT - DOG_SIZE / 2 - 24 },
  // far back with a long lens, so that a dog far to one side is not stretched
  back: STAGE_BACK,
});

export function RoomCanvas({
  scale,
  play,
  onReady,
  onFail,
  onEvent,
}: {
  scale: number;
  /** Filled once the dog can be played with. */
  play: RefObject<RoomPlay | null>;
  onReady(): void;
  /** The dog cannot be shown. Has to stay the same function, as the other two. */
  onFail(error: unknown): void;
  onEvent(event: 'fed' | 'fetched'): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const rig = useRef<DogRig | null>(null);
  const slow = useRef(true);
  const size = useRef(scale);
  useEffect(() => {
    size.current = scale;
  }, [scale]);
  const state = useRef({ width: 0, idle: 0, busy: false });

  useEffect(
    () => () => {
      play.current?.cancel();
      play.current = null;
    },
    [play],
  );

  const onFrame = useCallback(
    (dog: Dog3D, dt: number) => {
      const r = rig.current!;
      const s = state.current;
      dog.root.scale.setScalar(size.current);
      const width = box.current?.clientWidth || DOG_SIZE;
      if (width !== s.width) {
        s.width = width;
        r.setView(roomView(width));
      }
      if (!play.current) {
        play.current = createRoomPlay(r, (event) => {
          s.idle = 0;
          onEvent(event);
        });
        dog.setHeading(0, true);
        onReady();
      }
      const playing = play.current.update(dt);
      slow.current = !playing;
      if (playing) {
        s.busy = true;
        s.idle = 0;
        return 1;
      }
      if (s.busy) {
        s.busy = false;
        dog.setTravel(0);
        dog.setAction('happy');
        dog.setHeading(0);
      }
      s.idle += dt;
      if (dog.action === 'happy' && s.idle > GLAD) dog.setAction('idle');
      else if (dog.action === 'idle' && s.idle > SITS_AFTER) dog.setAction('sit');
      dog.lookAt(r.view.owner);
      dog.update(dt);
      return 1;
    },
    [play, onReady, onEvent],
  );

  return (
    <div ref={box} className="pet-room" style={{ height: ROOM_HEIGHT }}>
      <Pet3DCanvas size={DOG_SIZE} onFrame={onFrame} onFail={onFail} rig={rig} slow={slow} className="pet-room-canvas" />
    </div>
  );
}
