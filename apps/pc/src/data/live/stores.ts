import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import type { Store } from '../ports';

export { createStore, type MutableStore } from '../store';

export interface QueryState<T> {
  data: T | undefined;
  loading: boolean;
  error: unknown;
}

/** A TanStack query exposed as an external store (shares the cache with `@tarry/client/react`). */
export function queryStore<T>(qc: QueryClient, key: readonly unknown[], fn: () => Promise<T>): Store<QueryState<T>> {
  const observer = new QueryObserver<T, Error, T>(qc, { queryKey: key, queryFn: fn });
  let last = observer.getCurrentResult();
  let state: QueryState<T> = { data: last.data, loading: last.isPending, error: last.error };
  return {
    subscribe: (listener) => observer.subscribe(() => listener()),
    getSnapshot() {
      const r = observer.getCurrentResult();
      if (r !== last) {
        last = r;
        if (state.data !== r.data || state.loading !== r.isPending || state.error !== r.error) {
          state = { data: r.data, loading: r.isPending, error: r.error };
        }
      }
      return state;
    },
  };
}

type Snapshots<A extends readonly Store<unknown>[]> = { [K in keyof A]: A[K] extends Store<infer T> ? T : never };

/** Combines stores; recomputes only when a source snapshot changed. */
export function derived<const A extends readonly Store<unknown>[], T>(sources: A, compute: (...values: Snapshots<A>) => T): Store<T> {
  let lastValues: unknown[] | null = null;
  let cached!: T;
  return {
    subscribe(listener) {
      const offs = sources.map((s) => s.subscribe(listener));
      return () => offs.forEach((o) => o());
    },
    getSnapshot() {
      const values = sources.map((s) => s.getSnapshot());
      if (lastValues && values.every((v, i) => Object.is(v, lastValues![i]))) return cached;
      lastValues = values;
      cached = compute(...(values as unknown as Snapshots<A>));
      return cached;
    },
  };
}

/** A store that ticks (re-evaluates time dependent values such as the 90 s Core heartbeat rule). */
export function clockStore(intervalMs: number, now: () => number = Date.now): Store<number> & { stop(): void } {
  let value = Math.floor(now() / intervalMs);
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const tick = () => {
    const next = Math.floor(now() / intervalMs);
    if (next !== value) {
      value = next;
      listeners.forEach((l) => l());
    }
  };
  return {
    getSnapshot: () => value,
    subscribe(l) {
      listeners.add(l);
      timer ??= setInterval(tick, Math.min(intervalMs, 5_000));
      return () => {
        listeners.delete(l);
        if (listeners.size === 0 && timer) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
