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

export interface PlayDeps<Object, Throw, Boomerang extends Prop<Object>> {
  /** Into the scene, and out of it. */
  add(object: Object): void;
  remove(object: Object): void;
  treat(): Sequence<Object>;
  /** The boomerang that waits in front of the dog, with its measures. */
  boomerang(): Boomerang;
  fetch(t: Throw): Sequence<Object>;
  /** A treat was eaten, or the boomerang fetched. Not for one that was given up. */
  done(what: 'treat' | 'fetch'): void;
  /** The window for what is going on now. `small` is the dog's own again. */
  room(room: 'small' | 'menu' | 'stage', atOnce?: boolean): void;
}

export function createPlayHost<Object, Throw, Boomerang extends Prop<Object>>(deps: PlayDeps<Object, Throw, Boomerang>) {
  let playing: Playing = 'none';
  let sequence: Sequence<Object> | null = null;
  /** The boomerang that waits as a thing of its own. */
  let prop: Boomerang | null = null;
  /** The one a fetch flies and leaves on the ground: the same measures, and the sequence's object. */
  let lying: Boomerang | null = null;

  // Whatever throws on the way out, nothing is left half there.
  const dropSequence = () => {
    const gone = sequence;
    sequence = null;
    if (!gone) return;
    try {
      if (!gone.finished) gone.cancel();
    } finally {
      deps.remove(gone.object);
      gone.dispose();
    }
  };
  const dropProp = () => {
    const gone = prop;
    prop = null;
    if (!gone) return;
    deps.remove(gone.object);
    gone.dispose();
  };
  const end = (atOnce = false) => {
    if (playing === 'none') return;
    playing = 'none';
    lying = null;
    try {
      dropSequence();
    } finally {
      try {
        dropProp();
      } finally {
        deps.room('small', atOnce);
      }
    }
  };
  /** Something that gets a sequence or a prop going: if it fails, nothing is going on. The error goes on up. */
  const starting = (work: () => void) => {
    try {
      work();
    } catch (error) {
      end(true);
      throw error;
    }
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
    get grabbable(): Boomerang | null {
      return playing === 'aim' || playing === 'held' ? (prop ?? lying) : null;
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
      starting(() => {
        deps.room('stage');
        start(deps.treat());
      });
    },
    play() {
      if (playing !== 'menu') return;
      playing = 'aim';
      starting(() => {
        deps.room('stage');
        prop = deps.boomerang();
        deps.add(prop.object);
      });
    },
    grab() {
      if (playing === 'aim') playing = 'held';
    },
    /** Let go without a throw. */
    putBack() {
      if (playing === 'held') playing = 'aim';
    },
    throwIt(t: Throw) {
      const shape = prop ?? lying;
      if (playing !== 'held' || !shape) return;
      playing = 'fetch';
      starting(() => {
        lying = null;
        dropSequence();
        dropProp();
        const next = deps.fetch(t);
        // The sequence owns what it shows, and disposes it.
        lying = { ...shape, object: next.object, dispose: () => {} };
        start(next);
      });
    },
    /** One frame. False if no sequence steps the dog, so that the caller has to. */
    update(dtSeconds: number): boolean {
      if (!sequence || sequence.finished) return false;
      sequence.update(dtSeconds);
      if (sequence.finished) {
        if (playing === 'treat') {
          deps.done('treat');
          end();
        } else if (playing === 'fetch') {
          // The boomerang stays where the dog put it, to be thrown again.
          playing = 'aim';
          deps.done('fetch');
        }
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
