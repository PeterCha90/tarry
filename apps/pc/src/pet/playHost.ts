/**
 * What the owner and the dog are doing together: the menu, a treat, or the boomerang. It starts and ends the
 * sequences, and asks its host for the room they need. No three.js and no window here.
 */
export interface Sequence<Object> {
  readonly object: Object;
  readonly finished: boolean;
  update(dtSeconds: number): void;
  cancel(): void;
  dispose(): void;
}

export interface Prop<Object> {
  readonly object: Object;
  dispose(): void;
}

/** `aim`: the boomerang waits for a hand. `held`: it is in one. */
export type Playing = 'none' | 'menu' | 'treat' | 'aim' | 'held' | 'fetch';

export interface PlayDeps<Object, Throw> {
  /** Into the scene, and out of it. */
  add(object: Object): void;
  remove(object: Object): void;
  treat(): Sequence<Object>;
  /** The boomerang that waits in front of the dog. */
  boomerang(): Prop<Object>;
  fetch(t: Throw): Sequence<Object>;
  /** The window for what is going on now. `small` is the dog's own again. */
  room(room: 'small' | 'menu' | 'stage', atOnce?: boolean): void;
}

export function createPlayHost<Object, Throw>(deps: PlayDeps<Object, Throw>) {
  let playing: Playing = 'none';
  let sequence: Sequence<Object> | null = null;
  let prop: Prop<Object> | null = null;

  const dropSequence = () => {
    if (!sequence) return;
    if (!sequence.finished) sequence.cancel();
    deps.remove(sequence.object);
    sequence.dispose();
    sequence = null;
  };
  const dropProp = () => {
    if (!prop) return;
    deps.remove(prop.object);
    prop.dispose();
    prop = null;
  };
  const end = (atOnce = false) => {
    if (playing === 'none') return;
    dropSequence();
    dropProp();
    playing = 'none';
    deps.room('small', atOnce);
  };
  const start = (next: Sequence<Object>) => {
    sequence = next;
    deps.add(next.object);
  };

  return {
    get playing(): Playing {
      return playing;
    },
    /** The boomerang that can be taken hold of, waiting or in the hand, or null. */
    get grabbable(): Object | null {
      if (playing !== 'aim' && playing !== 'held') return null;
      return (prop ?? sequence)?.object ?? null;
    },
    openMenu() {
      if (playing !== 'none') return;
      playing = 'menu';
      deps.room('menu');
    },
    closeMenu() {
      if (playing === 'menu') end();
    },
    feed() {
      if (playing !== 'menu') return;
      playing = 'treat';
      deps.room('stage');
      start(deps.treat());
    },
    play() {
      if (playing !== 'menu') return;
      playing = 'aim';
      deps.room('stage');
      prop = deps.boomerang();
      deps.add(prop.object);
    },
    grab() {
      if (playing === 'aim') playing = 'held';
    },
    /** Let go without a throw. */
    putBack() {
      if (playing === 'held') playing = 'aim';
    },
    throwIt(t: Throw) {
      if (playing !== 'held') return;
      dropSequence();
      dropProp();
      playing = 'fetch';
      start(deps.fetch(t));
    },
    /** One frame. False if no sequence steps the dog, so that the caller has to. */
    update(dtSeconds: number): boolean {
      if (!sequence || sequence.finished) return false;
      sequence.update(dtSeconds);
      if (sequence.finished) {
        if (playing === 'treat') end();
        // The boomerang stays where the dog put it, to be thrown again.
        else if (playing === 'fetch') playing = 'aim';
      }
      return true;
    },
    /** Escape, or a click somewhere else: over the menu or the game. A treat on its way is eaten all the same. */
    leave() {
      if (playing !== 'treat') end();
    },
    /** It cannot go on: the dog is taken, its ground is gone, or the screen changed. */
    cancel() {
      end(true);
    },
  };
}
