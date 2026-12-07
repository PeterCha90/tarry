import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppIconSync, decideAppIcon } from './appIcon';

describe('decideAppIcon', () => {
  it('preset profile -> preset icon', () => {
    expect(decideAppIcon('signedIn', { preset_id: 'dog-03', image_url: null })).toEqual({ kind: 'preset', presetId: 'dog-03' });
    expect(decideAppIcon('signedIn', { preset_id: 'dog-10' })).toEqual({ kind: 'preset', presetId: 'dog-10' });
  });
  it('uploaded image wins over the preset', () => {
    expect(decideAppIcon('signedIn', { preset_id: 'dog-03', image_url: 'https://x/a.png' })).toEqual({ kind: 'image', url: 'https://x/a.png' });
  });
  it('signed out -> reset', () => {
    expect(decideAppIcon('signedOut', { preset_id: 'dog-03' })).toEqual({ kind: 'reset' });
    expect(decideAppIcon('signedOut', null)).toEqual({ kind: 'reset' });
  });
  it('loading / no profile yet -> keep', () => {
    expect(decideAppIcon('loading', null)).toEqual({ kind: 'keep' });
    expect(decideAppIcon('signedIn', null)).toEqual({ kind: 'keep' });
  });
  it('unknown preset id -> reset to default', () => {
    expect(decideAppIcon('signedIn', { preset_id: 'dog-99' })).toEqual({ kind: 'reset' });
    expect(decideAppIcon('signedIn', { preset_id: null })).toEqual({ kind: 'reset' });
  });
});

describe('createAppIconSync', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const mk = () => ({ setAppIcon: vi.fn(async (_s: unknown) => {}), resetAppIcon: vi.fn(async () => {}) });

  it('debounces bursts and applies only the last', async () => {
    const n = mk();
    const s = createAppIconSync(n, { debounceMs: 100 });
    s.update({ kind: 'preset', presetId: 'dog-01' });
    s.update({ kind: 'preset', presetId: 'dog-02' });
    await vi.advanceTimersByTimeAsync(150);
    expect(n.setAppIcon).toHaveBeenCalledTimes(1);
    expect(n.setAppIcon).toHaveBeenCalledWith({ presetId: 'dog-02' });
  });

  it('is a no-op when the icon is unchanged', async () => {
    const n = mk();
    const s = createAppIconSync(n, { debounceMs: 10 });
    s.update({ kind: 'preset', presetId: 'dog-04' });
    await vi.advanceTimersByTimeAsync(20);
    s.update({ kind: 'preset', presetId: 'dog-04' });
    await vi.advanceTimersByTimeAsync(20);
    expect(n.setAppIcon).toHaveBeenCalledTimes(1);
  });

  it('downloads an uploaded image and sends its bytes', async () => {
    const n = mk();
    const bytes = new Uint8Array([1, 2, 3]);
    const fetchBytes = vi.fn(async (_u: string) => bytes);
    const s = createAppIconSync(n, { debounceMs: 10, fetchBytes });
    s.update({ kind: 'image', url: 'https://x/a.png' });
    await vi.advanceTimersByTimeAsync(20);
    expect(fetchBytes).toHaveBeenCalledWith('https://x/a.png');
    expect(n.setAppIcon).toHaveBeenCalledWith({ imageBytes: bytes });
  });

  it('resets on sign-out, and "keep" does nothing', async () => {
    const n = mk();
    const s = createAppIconSync(n, { debounceMs: 10 });
    s.update({ kind: 'preset', presetId: 'dog-01' });
    await vi.advanceTimersByTimeAsync(20);
    s.update({ kind: 'keep' });
    await vi.advanceTimersByTimeAsync(20);
    expect(n.resetAppIcon).not.toHaveBeenCalled();
    s.update({ kind: 'reset' });
    await vi.advanceTimersByTimeAsync(20);
    expect(n.resetAppIcon).toHaveBeenCalledTimes(1);
  });

  it('retries after a failed apply and reports the error', async () => {
    const n = mk();
    n.setAppIcon.mockRejectedValueOnce(new Error('boom'));
    const onError = vi.fn();
    const s = createAppIconSync(n, { debounceMs: 10, onError });
    s.update({ kind: 'preset', presetId: 'dog-05' });
    await vi.advanceTimersByTimeAsync(20);
    expect(onError).toHaveBeenCalledTimes(1);
    s.update({ kind: 'preset', presetId: 'dog-05' });
    await vi.advanceTimersByTimeAsync(20);
    expect(n.setAppIcon).toHaveBeenCalledTimes(2);
  });

  it('drops a download that was superseded', async () => {
    const n = mk();
    let release!: (b: Uint8Array) => void;
    const fetchBytes = vi.fn((_u: string) => new Promise<Uint8Array>((r) => (release = r)));
    const s = createAppIconSync(n, { debounceMs: 10, fetchBytes });
    s.update({ kind: 'image', url: 'u' });
    await vi.advanceTimersByTimeAsync(20);
    s.update({ kind: 'preset', presetId: 'dog-02' });
    release(new Uint8Array([9]));
    await vi.advanceTimersByTimeAsync(20);
    expect(n.setAppIcon).toHaveBeenCalledTimes(1);
    expect(n.setAppIcon).toHaveBeenCalledWith({ presetId: 'dog-02' });
  });
});
