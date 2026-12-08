import type { OAuthFlow } from '@tarry/client';
import { createOAuthReturn } from './oauthReturn';

const flowOf = (complete: jest.Mock): OAuthFlow => ({ url: 'https://p.supabase.co/auth/v1/authorize', complete }) as unknown as OAuthFlow;
const link = 'tarry://auth/callback?code=abc';

describe('createOAuthReturn', () => {
  it('redeems the link once, even when it arrives twice', async () => {
    const complete = jest.fn(async () => ({}));
    const ret = createOAuthReturn();
    const flow = flowOf(complete);
    ret.begin(flow);
    expect(ret.waiting(flow)).toBe(true);
    const first = ret.complete(link);
    const second = ret.complete(link);
    await Promise.all([first, second]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(link);
    expect(ret.waiting(flow)).toBe(false);
    await expect(ret.result()).resolves.toBeUndefined();
  });

  it('has nothing to do with a link nobody is waiting for', () => {
    const ret = createOAuthReturn();
    expect(ret.complete(link)).toBeNull();
    const flow = flowOf(jest.fn());
    ret.begin(flow);
    ret.abandon(flow);
    expect(ret.complete(link)).toBeNull();
    expect(ret.result()).toBeNull();
  });

  it('both arrivals see the same failure', async () => {
    const ret = createOAuthReturn();
    ret.begin(flowOf(jest.fn(async () => Promise.reject(new Error('denied')))));
    const first = ret.complete(link);
    const second = ret.complete(link);
    await expect(first).rejects.toThrow('denied');
    await expect(second).rejects.toThrow('denied');
  });

  it('a new sign-in forgets the previous link', async () => {
    const ret = createOAuthReturn();
    const old = jest.fn(async () => ({}));
    ret.begin(flowOf(old));
    await ret.complete(link);
    const next = jest.fn(async () => ({}));
    ret.begin(flowOf(next));
    await ret.complete(link);
    expect(old).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
