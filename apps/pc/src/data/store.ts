import type { Store } from './ports';

export interface MutableStore<T> extends Store<T> {
  set(next: T): void;
  update(fn: (prev: T) => T): void;
}

/** Tiny external store compatible with `useSyncExternalStore`. */
export function createStore<T>(initial: T): MutableStore<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  return {
    getSnapshot: () => state,
    subscribe(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    set(next) {
      if (Object.is(next, state)) return;
      state = next;
      emit();
    },
    update(fn) {
      this.set(fn(state));
    },
  };
}
