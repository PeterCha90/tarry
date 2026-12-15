import { useEffect, useSyncExternalStore } from 'react';
import { useNative } from '../data/provider';
import type { AppUpdateInfo, NativeApi } from '../native/bridge';

/**
 * "A newer Tarry is out" on the PC. The app asks the release server shortly after it starts and every six
 * hours after that (a Core PC stays on for days). It never installs by itself: a restart stops whatever the
 * assistant is doing, so the user picks the moment.
 */

export const UPDATE_FIRST_CHECK_MS = 8_000;
export const UPDATE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
export const UPDATE_HIDDEN_KEY = 'tarry.pc.updateHidden';

export interface AppUpdateState {
  /** This app's version, null until the native side has answered. */
  current: string | null;
  available: AppUpdateInfo | null;
  /** 'ok' once a check has answered, 'failed' when the last one could not. */
  status: 'idle' | 'ok' | 'failed';
  phase: 'idle' | 'downloading' | 'installing' | 'failed';
  /** Downloaded share 0..1, null while the size is not known. */
  progress: number | null;
  /** Why the last install failed, as the updater said it (shown so the user can tell us). */
  error: string | null;
  /** The version whose card in the sidebar the user closed: Settings still shows it. */
  hidden: string | null;
}

function readHidden(): string | null {
  try {
    return localStorage.getItem(UPDATE_HIDDEN_KEY);
  } catch {
    return null;
  }
}

export function createAppUpdater(native: Pick<NativeApi, 'appVersion' | 'checkUpdate' | 'installUpdate'>) {
  let state: AppUpdateState = { current: null, available: null, status: 'idle', phase: 'idle', progress: null, error: null, hidden: readHidden() };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<AppUpdateState>) => {
    state = { ...state, ...patch };
    for (const l of [...listeners]) l();
  };
  let running: Promise<AppUpdateState> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let first: ReturnType<typeof setTimeout> | null = null;
  let users = 0;

  const check = (): Promise<AppUpdateState> => {
    // a check while an install is under way would replace the update that is being installed
    if (state.phase === 'downloading' || state.phase === 'installing') return Promise.resolve(state);
    running ??= (async () => {
      try {
        if (state.current === null) set({ current: await native.appVersion() });
        set({ available: await native.checkUpdate(), status: 'ok' });
      } catch {
        // keeps what an earlier check found
        set({ status: 'failed' });
      }
      return state;
    })().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check,
    /** Starts the periodic checks while someone shows the result; returns the stop. */
    watch(): () => void {
      users += 1;
      if (users === 1) {
        first = setTimeout(() => void check(), UPDATE_FIRST_CHECK_MS);
        timer = setInterval(() => void check(), UPDATE_CHECK_EVERY_MS);
      }
      return () => {
        users -= 1;
        if (users > 0) return;
        if (first) clearTimeout(first);
        if (timer) clearInterval(timer);
        first = timer = null;
      };
    },
    /** Downloads, installs and restarts. On failure the phase is 'failed' and the update can be tried again. */
    async install(): Promise<void> {
      if (!state.available || state.phase === 'downloading' || state.phase === 'installing') return;
      set({ phase: 'downloading', progress: null, error: null });
      try {
        await native.installUpdate((progress) => set(progress === 1 ? { phase: 'installing', progress: 1 } : { progress }));
        set({ phase: 'installing', progress: 1 });
      } catch (e) {
        set({ phase: 'failed', progress: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) || null });
      }
    },
    /** Closes the sidebar card for this version. */
    hide(): void {
      const version = state.available?.version ?? null;
      if (!version) return;
      try {
        localStorage.setItem(UPDATE_HIDDEN_KEY, version);
      } catch {
        // not remembered: the card comes back at the next start
      }
      set({ hidden: version });
    },
  };
}

export type AppUpdater = ReturnType<typeof createAppUpdater>;

const updaters = new WeakMap<object, AppUpdater>();

/** One updater per native API, shared by the sidebar card and Settings. */
export function updaterFor(native: NativeApi): AppUpdater {
  let u = updaters.get(native);
  if (!u) {
    u = createAppUpdater(native);
    updaters.set(native, u);
  }
  return u;
}

export function useAppUpdate(): { state: AppUpdateState; updater: AppUpdater } {
  const updater = updaterFor(useNative());
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot);
  useEffect(() => updater.watch(), [updater]);
  return { state, updater };
}
