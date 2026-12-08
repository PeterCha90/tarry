import type { OAuthFlow } from '@tarry/client';

/**
 * Keeps track of the one Google / Apple sign-in in flight.
 *
 * Its return link can reach the app twice: as the result of the auth sheet, and (on Android) as a deep link routed
 * to /auth/callback. The link carries a one-time code, so whichever arrives first redeems it and the other waits on
 * the same result instead of spending the code again.
 */
export function createOAuthReturn() {
  let flow: OAuthFlow | null = null;
  let done: { url: string; result: Promise<void> } | null = null;
  return {
    begin(next: OAuthFlow): void {
      flow = next;
      done = null;
    },
    /** Redeems `url` with the waiting sign-in. Null when no sign-in is waiting for this link. */
    complete(url: string): Promise<void> | null {
      if (done?.url === url) return done.result;
      if (!flow) return null;
      const current = flow;
      flow = null;
      const result = current.complete(url).then(() => undefined);
      done = { url, result };
      return result;
    },
    /** True while `f` has not received its link yet. */
    waiting(f: OAuthFlow): boolean {
      return flow === f;
    },
    /** Forgets `f` if it is still waiting (the sheet was closed). */
    abandon(f: OAuthFlow): void {
      if (flow === f) flow = null;
    },
    /** Outcome of the link that was redeemed, or null when none was. */
    result(): Promise<void> | null {
      return done?.result ?? null;
    },
  };
}
