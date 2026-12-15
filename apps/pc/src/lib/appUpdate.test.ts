import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_CHECK_EVERY_MS, UPDATE_FIRST_CHECK_MS, UPDATE_HIDDEN_KEY, createAppUpdater } from './appUpdate';

function fakeNative(over: Partial<Parameters<typeof createAppUpdater>[0]> = {}) {
  return {
    appVersion: vi.fn(async () => '0.1.0'),
    checkUpdate: vi.fn(async () => ({ version: '0.2.0', notes: '사진을 기록에 넣을 수 있어요' }) as { version: string; notes: string | null } | null),
    installUpdate: vi.fn(async (onProgress: (f: number | null) => void) => {
      onProgress(null);
      onProgress(0.5);
      onProgress(1);
    }),
    ...over,
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('the PC updater', () => {
  it('reports the app version and the newer one', async () => {
    const u = createAppUpdater(fakeNative());
    expect(await u.check()).toMatchObject({ current: '0.1.0', available: { version: '0.2.0' }, status: 'ok' });
  });

  it('says nothing is newer when the server has none', async () => {
    const u = createAppUpdater(fakeNative({ checkUpdate: vi.fn(async () => null) }));
    expect(await u.check()).toMatchObject({ available: null, status: 'ok' });
  });

  it('keeps a known update when a later check fails', async () => {
    const checkUpdate = vi.fn().mockResolvedValueOnce({ version: '0.2.0', notes: null }).mockRejectedValueOnce(new Error('offline'));
    const u = createAppUpdater(fakeNative({ checkUpdate }));
    await u.check();
    expect(await u.check()).toMatchObject({ available: { version: '0.2.0' }, status: 'failed' });
  });

  it('asks a little after the start and then every six hours, only while someone is watching', async () => {
    vi.useFakeTimers();
    const native = fakeNative();
    const u = createAppUpdater(native);
    const stop = u.watch();
    expect(native.checkUpdate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UPDATE_FIRST_CHECK_MS);
    expect(native.checkUpdate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS);
    expect(native.checkUpdate).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS * 2);
    expect(native.checkUpdate).toHaveBeenCalledTimes(2);
  });

  it('installs only on request, reporting progress, and does not check meanwhile', async () => {
    let release!: () => void;
    const native = fakeNative({
      installUpdate: vi.fn(async (onProgress: (f: number | null) => void) => {
        onProgress(0.4);
        await new Promise<void>((r) => (release = r));
      }),
    });
    const u = createAppUpdater(native);
    await u.install(); // nothing known yet
    expect(native.installUpdate).not.toHaveBeenCalled();

    await u.check();
    const done = u.install();
    await vi.waitFor(() => expect(u.getSnapshot()).toMatchObject({ phase: 'downloading', progress: 0.4 }));
    await u.check();
    expect(native.checkUpdate).toHaveBeenCalledTimes(1);
    release();
    await done;
    expect(u.getSnapshot().phase).toBe('installing');
  });

  it('can be tried again after a failed install', async () => {
    const native = fakeNative({ installUpdate: vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined) });
    const u = createAppUpdater(native);
    await u.check();
    await u.install();
    expect(u.getSnapshot().phase).toBe('failed');
    // the reason is kept for the card, and gone once the next try starts
    expect(u.getSnapshot().error).toBe('disk full');
    await u.install();
    expect(u.getSnapshot().phase).toBe('installing');
    expect(u.getSnapshot().error).toBeNull();
  });

  it('remembers the version whose card was closed', async () => {
    const u = createAppUpdater(fakeNative());
    await u.check();
    u.hide();
    expect(u.getSnapshot().hidden).toBe('0.2.0');
    expect(localStorage.getItem(UPDATE_HIDDEN_KEY)).toBe('0.2.0');
    expect(createAppUpdater(fakeNative()).getSnapshot().hidden).toBe('0.2.0');
  });
});
