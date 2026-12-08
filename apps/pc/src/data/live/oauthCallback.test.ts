import { describe, expect, it, vi } from 'vitest';
import { OAuthTimeoutError, createProviderSignIn, isCallbackLink, waitForCallbackLink } from './oauthCallback';

function fakeSource() {
  const listeners = new Set<(u: string) => void>();
  const unsub = vi.fn();
  return {
    subscribe: async (cb: (u: string) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
        unsub();
      };
    },
    emit: (u: string) => listeners.forEach((l) => l(u)),
    listeners,
    unsub,
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('isCallbackLink', () => {
  it('accepts the callback and its query/fragment, rejects look-alikes', () => {
    expect(isCallbackLink('tarry://auth/callback?code=abc')).toBe(true);
    expect(isCallbackLink('tarry://auth/callback#access_token=x')).toBe(true);
    expect(isCallbackLink('tarry://auth/callback')).toBe(true);
    expect(isCallbackLink('tarry://google-oauth?ok=1')).toBe(false);
    expect(isCallbackLink('tarry://auth/callbackevil?code=1')).toBe(false);
    expect(isCallbackLink('https://x.test/tarry://auth/callback')).toBe(false);
  });
});

describe('waitForCallbackLink', () => {
  it('ignores other links and resolves with the callback link, then unsubscribes', async () => {
    const src = fakeSource();
    const p = waitForCallbackLink({ subscribe: src.subscribe, signal: new AbortController().signal });
    await tick();
    src.emit('tarry://google-oauth?connected=1');
    src.emit('tarry://auth/other');
    src.emit('tarry://auth/callback?code=ok');
    await expect(p).resolves.toBe('tarry://auth/callback?code=ok');
    expect(src.unsub).toHaveBeenCalledTimes(1);
    expect(src.listeners.size).toBe(0);
  });

  it('resolves null (no error) when aborted, and unsubscribes', async () => {
    const src = fakeSource();
    const ac = new AbortController();
    const p = waitForCallbackLink({ subscribe: src.subscribe, signal: ac.signal });
    await tick();
    ac.abort();
    await expect(p).resolves.toBeNull();
    expect(src.listeners.size).toBe(0);
  });

  it('unsubscribes even when the subscription resolves after the wait already ended', async () => {
    const un = vi.fn();
    const ac = new AbortController();
    const p = waitForCallbackLink({ subscribe: () => new Promise((r) => setTimeout(() => r(un), 10)), signal: ac.signal });
    ac.abort();
    await expect(p).resolves.toBeNull();
    await new Promise((r) => setTimeout(r, 30));
    expect(un).toHaveBeenCalledTimes(1);
  });

  it('rejects with OAuthTimeoutError after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const src = fakeSource();
      const p = waitForCallbackLink({ subscribe: src.subscribe, signal: new AbortController().signal, timeoutMs: 300_000 });
      const assertion = expect(p).rejects.toBeInstanceOf(OAuthTimeoutError);
      await vi.advanceTimersByTimeAsync(300_001);
      await assertion;
      expect(src.listeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('createProviderSignIn', () => {
  function setup(overrides: Partial<Parameters<typeof createProviderSignIn<'google' | 'apple'>>[0]> = {}) {
    const src = fakeSource();
    const completes: Array<ReturnType<typeof vi.fn>> = [];
    const opened: string[] = [];
    const run = createProviderSignIn<'google' | 'apple'>({
      startOAuth: async (p) => {
        const complete = vi.fn(async () => ({}));
        completes.push(complete);
        return { url: `https://idp.test/${p}`, complete };
      },
      openExternal: async (u) => void opened.push(u),
      subscribe: src.subscribe,
      mapError: (e) => (e instanceof Error && e.message === 'refused' ? 'cancelled' : e instanceof Error ? e : new Error(String(e))),
      ...overrides,
    });
    return { run, src, completes, opened };
  }

  it('opens the consent page, ignores a stale/foreign link, completes on the callback', async () => {
    const { run, src, completes, opened } = setup();
    const p = run('google');
    await tick();
    expect(opened).toEqual(['https://idp.test/google']);
    src.emit('tarry://google-oauth?connected=1');
    expect(completes[0]).not.toHaveBeenCalled();
    src.emit('tarry://auth/callback?code=ok');
    await expect(p).resolves.toEqual({ cancelled: false });
    expect(completes[0]).toHaveBeenCalledWith('tarry://auth/callback?code=ok');
    expect(src.listeners.size).toBe(0);
  });

  it('maps a refusal at the provider to cancelled', async () => {
    const { run, src, completes } = setup();
    const p = run('apple');
    await tick();
    completes[0]!.mockRejectedValueOnce(new Error('refused'));
    src.emit('tarry://auth/callback?error=access_denied');
    await expect(p).resolves.toEqual({ cancelled: true });
  });

  it('rethrows a real failure', async () => {
    const { run, src, completes } = setup();
    const p = run('apple');
    await tick();
    completes[0]!.mockRejectedValueOnce(new Error('boom'));
    src.emit('tarry://auth/callback?code=x');
    await expect(p).rejects.toThrow('boom');
  });

  it('a second click ends the first wait as cancelled and only the newest completes', async () => {
    const { run, src, completes } = setup();
    const first = run('google');
    await tick();
    const second = run('apple');
    await expect(first).resolves.toEqual({ cancelled: true });
    await tick();
    src.emit('tarry://auth/callback?code=new');
    await expect(second).resolves.toEqual({ cancelled: false });
    expect(completes[0]).not.toHaveBeenCalled();
    expect(completes[1]).toHaveBeenCalledTimes(1);
  });

  it('gives up with the timeout error and unsubscribes', async () => {
    const { run, src } = setup({ timeoutMs: 20 });
    await expect(run('google')).rejects.toBeInstanceOf(OAuthTimeoutError);
    expect(src.listeners.size).toBe(0);
  });
});
