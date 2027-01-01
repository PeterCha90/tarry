/**
 * Grows the dog's window for the menu and for the stage, and makes it small again, without the dog moving on the
 * screen. The canvas hangs from the lower left of the window by two offsets, one for the small window and one for a
 * grown one (a media query picks), so that the page is right in the very layout in which the window changes size.
 * One change at a time, in the order asked for.
 */
import { canvasShift, type Frame } from './stage';

export interface PetWindowDeps {
  /** Moves and resizes the window in one step. */
  setFrame(frame: Frame): Promise<unknown>;
  /** The offsets of the canvas from the window's left edge, in the small window and in a grown one. */
  shift(smallLeft: number, wideLeft: number): void;
  /** Resolves when what the page shows now is on the screen. */
  painted(): Promise<unknown>;
  failed(error: unknown): void;
}

export interface PetWindow {
  /** The window as it is now, or null while it is small: then it goes where the dog goes. */
  readonly grown: Frame | null;
  /** Left edge of the canvas on the screen, while grown. */
  readonly canvasX: number;
  /** A change is under way. */
  readonly busy: boolean;
  /** `draw` puts the canvas into the shape it has in the grown window and draws it; its left edge is then at `canvasX`. */
  grow(small: Frame, grown: Frame, canvasX: number, draw: () => void, done?: () => void): Promise<void>;
  /** `draw` puts the small canvas back and draws it. It is called once the window is small. */
  shrink(small: Frame, draw: () => void): Promise<void>;
}

export function createPetWindow({ setFrame, shift, painted, failed }: PetWindowDeps): PetWindow {
  let grown: Frame | null = null;
  let canvasX = 0;
  let waiting = 0;
  let chain: Promise<void> = Promise.resolve();
  /** A shrink that did not work: tried again before the next grow. */
  let unshrunk: { small: Frame; draw: () => void } | null = null;
  const queue = (change: () => Promise<void>) => {
    waiting++;
    chain = chain
      .then(change)
      .catch(failed)
      .finally(() => void waiting--);
    return chain;
  };

  const makeSmall = async (small: Frame, draw: () => void) => {
    if (!grown) return;
    unshrunk = { small, draw };
    shift(canvasX - small.x, canvasX - grown.x);
    // Once more if it fails. If it fails again the window is still large, and is known to be.
    await setFrame(small).catch(() => setFrame(small));
    await painted();
    unshrunk = null;
    grown = null;
    canvasX = small.x;
    shift(0, 0);
    draw();
  };

  return {
    get grown() {
      return grown;
    },
    get canvasX() {
      return canvasX;
    },
    get busy() {
      return waiting > 0;
    },
    grow: (small, frame, x, draw, done) =>
      queue(async () => {
        if (unshrunk) await makeSmall(unshrunk.small, unshrunk.draw);
        const { smallLeft, wideLeft } = canvasShift(x, small, frame);
        shift(smallLeft, wideLeft);
        draw();
        // Seen through the small window it looks as before. Only then is there more to see.
        await painted();
        canvasX = x;
        grown = frame;
        await setFrame(frame);
        done?.();
      }),
    shrink: (small, draw) => queue(() => makeSmall(small, draw)),
  };
}
