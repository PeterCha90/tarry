/**
 * Waits for the `tarry://auth/callback` link the system browser comes back on after an OAuth consent.
 * Pure (no Tauri, no React) so the rules are unit-tested:
 *  - only links starting with `prefix` count; anything else is ignored
 *  - the caller subscribes to NEW links only (never the launch link), see `NativeApi.onNewDeepLink`
 *  - resolves `null` when `signal` aborts (the person backed out or started again): no error
 *  - rejects with `OAuthTimeoutError` after `timeoutMs`
 *  - always unsubscribes, also when the subscription itself resolves after the wait already ended
 */
export const OAUTH_CALLBACK_PREFIX = 'tarry://auth/callback';
export const OAUTH_TIMEOUT_MS = 5 * 60_000;

export class OAuthTimeoutError extends Error {
  constructor() {
    super('oauth callback timed out');
    this.name = 'OAuthTimeoutError';
  }
}

export interface WaitForCallbackOptions {
  subscribe: (cb: (url: string) => void) => Promise<() => void>;
  signal: AbortSignal;
  prefix?: string;
  timeoutMs?: number;
}

/** `url` is exactly the callback or continues it with `?`, `#` or `/` (rejects `tarry://auth/callbackx`). */
export function isCallbackLink(url: string, prefix: string = OAUTH_CALLBACK_PREFIX): boolean {
  if (!url.startsWith(prefix)) return false;
  const next = url.charAt(prefix.length);
  return next === '' || next === '?' || next === '#' || next === '/';
}

export function waitForCallbackLink(opts: WaitForCallbackOptions): Promise<string | null> {
  const { subscribe, signal, prefix = OAUTH_CALLBACK_PREFIX, timeoutMs = OAUTH_TIMEOUT_MS } = opts;
  return new Promise<string | null>((resolve, reject) => {
    let done = false;
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      try {
        unsubscribe?.();
      } catch {
        // nothing to clean up
      }
      settle();
    };
    const onAbort = () => finish(() => resolve(null));

    if (signal.aborted) return resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(() => reject(new OAuthTimeoutError())), timeoutMs);

    subscribe((url) => {
      if (isCallbackLink(url, prefix)) finish(() => resolve(url));
    }).then(
      (un) => {
        if (done) {
          try {
            un();
          } catch {
            // already gone
          }
        } else {
          unsubscribe = un;
        }
      },
      (e) => finish(() => reject(e)),
    );
  });
}

// ---- the whole provider sign-in, with its collaborators injected ---------------------------

export interface OAuthFlowLike {
  url: string;
  complete(callbackUrl: string): Promise<unknown>;
}

export interface ProviderSignInDeps<P extends string> {
  startOAuth(provider: P, opts: { redirectTo: string }): Promise<OAuthFlowLike>;
  openExternal(url: string): Promise<void>;
  /** New deep links only (never the launch link). */
  subscribe: (cb: (url: string) => void) => Promise<() => void>;
  /** Turns a thrown value into the error to show; return `'cancelled'` for "the person refused". */
  mapError(e: unknown): Error | 'cancelled';
  timeoutMs?: number;
}

/**
 * One sign-in at a time: starting another aborts the older wait (it resolves `{ cancelled: true }`, no error) and
 * only the newest flow may call `complete` (its PKCE proof lives in memory).
 */
export function createProviderSignIn<P extends string>(deps: ProviderSignInDeps<P>) {
  let current: AbortController | null = null;
  return async function signInWithProvider(provider: P): Promise<{ cancelled: boolean }> {
    current?.abort();
    const attempt = new AbortController();
    current = attempt;
    const isCurrent = () => current === attempt && !attempt.signal.aborted;
    try {
      const flow = await deps.startOAuth(provider, { redirectTo: OAUTH_CALLBACK_PREFIX });
      if (!isCurrent()) return { cancelled: true };
      // subscribe before the browser opens, so a fast return cannot be missed
      const link = waitForCallbackLink({ subscribe: deps.subscribe, signal: attempt.signal, timeoutMs: deps.timeoutMs });
      link.catch(() => undefined); // reported through the await below
      await deps.openExternal(flow.url);
      const url = await link;
      if (url === null || !isCurrent()) return { cancelled: true };
      await flow.complete(url);
      return { cancelled: false };
    } catch (e) {
      const mapped = deps.mapError(e);
      if (mapped === 'cancelled') return { cancelled: true };
      throw mapped;
    } finally {
      attempt.abort(); // ends the wait and unsubscribes
      if (current === attempt) current = null;
    }
  };
}
