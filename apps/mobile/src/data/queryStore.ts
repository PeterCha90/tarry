/**
 * `Store<T>` (useSyncExternalStore) helpers on top of TanStack Query, so the screens' port seam can be backed by
 * the `@tarry/client` cache. A store keeps a query observer alive while it has listeners (fetching, refetch on
 * invalidation by Realtime) and reads the cache directly, so it survives `removeQueries` on sign-out.
 */
import { QueryObserver, hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { Store } from './ports';

export interface Snap<T> {
  data: T | undefined;
  /** No data yet and no error. */
  loading: boolean;
  error: unknown;
}

const LOADING: Snap<never> = { data: undefined, loading: true, error: null };

export interface QueryStoreOptions<T> {
  queryKey: QueryKey;
  queryFn: () => Promise<T>;
  staleTime?: number;
  /** How long the data stays in memory after the last screen stopped looking at it. */
  gcTime?: number;
  refetchInterval?: number;
  retry?: boolean | number;
}

export function queryStore<T>(qc: QueryClient, opts: QueryStoreOptions<T>): Store<Snap<T>> {
  const hash = hashKey(opts.queryKey);
  let lastState: unknown = null;
  let snap: Snap<T> = LOADING;
  const read = (): Snap<T> => {
    const state = qc.getQueryCache().find<T>({ queryKey: opts.queryKey, exact: true })?.state;
    if (!state) return LOADING;
    if (state === lastState) return snap;
    lastState = state;
    snap = {
      data: state.data,
      loading: state.data === undefined && state.status === 'pending',
      error: state.error,
    };
    return snap;
  };
  return {
    getSnapshot: read,
    subscribe(listener) {
      const observer = new QueryObserver<T>(qc, {
        queryKey: opts.queryKey,
        queryFn: opts.queryFn,
        ...(opts.staleTime !== undefined ? { staleTime: opts.staleTime } : {}),
        ...(opts.gcTime !== undefined ? { gcTime: opts.gcTime } : {}),
        ...(opts.refetchInterval !== undefined ? { refetchInterval: opts.refetchInterval } : {}),
        ...(opts.retry !== undefined ? { retry: opts.retry } : {}),
      });
      const offObserver = observer.subscribe(() => undefined);
      const offCache = qc.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === hash) listener();
      });
      return () => {
        offCache();
        offObserver();
      };
    },
  };
}

/** Combines stores; the result keeps its identity until one input snapshot changes. */
export function derive<R>(inputs: readonly Store<unknown>[], compute: (snaps: unknown[]) => R): Store<R> {
  let last: unknown[] | null = null;
  let value: R;
  return {
    getSnapshot() {
      const snaps = inputs.map((s) => s.getSnapshot());
      if (last && snaps.length === last.length && snaps.every((s, i) => Object.is(s, last?.[i]))) return value;
      last = snaps;
      value = compute(snaps);
      return value;
    },
    subscribe(listener) {
      const offs = inputs.map((s) => s.subscribe(listener));
      return () => offs.forEach((off) => off());
    },
  };
}

/** Adapts an external subscribe/getSnapshot pair (LiveChatStore) to a Store. */
export function fromExternal<T>(subscribe: (l: () => void) => () => void, getSnapshot: () => T): Store<T> {
  return { subscribe, getSnapshot };
}
