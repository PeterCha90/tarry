import { applyAppIcon, decideAppIcon, iconNameForPreset, requestAppIcon, type AlternateIconsApi } from './appIcon';

function fakeApi(current: string | null = null, supports = true): AlternateIconsApi & { setAlternateAppIcon: jest.Mock } {
  return {
    supportsAlternateIcons: supports,
    getAppIconName: () => current,
    setAlternateAppIcon: jest.fn(async (n: string | null) => n),
  };
}

describe('iconNameForPreset', () => {
  it('maps dog-XX to PascalCase DogXX', () => {
    expect(iconNameForPreset('dog-01')).toBe('Dog01');
    expect(iconNameForPreset('dog-10')).toBe('Dog10');
    expect(iconNameForPreset('dog-11')).toBe('Dog11');
  });
  it('rejects unknown ids', () => {
    expect(iconNameForPreset('dog-12')).toBeNull();
    expect(iconNameForPreset('cat-01')).toBeNull();
    expect(iconNameForPreset(null)).toBeNull();
  });
});

describe('decideAppIcon', () => {
  it('preset -> set', () => {
    expect(decideAppIcon('signedIn', { preset_id: 'dog-07', image_url: null })).toEqual({ kind: 'set', name: 'Dog07' });
  });
  it('uploaded photo -> reset', () => {
    expect(decideAppIcon('signedIn', { preset_id: 'dog-07', image_url: 'https://x/p.jpg' })).toEqual({ kind: 'reset' });
  });
  it('signed out / loading / no profile -> keep (no system alert for a blink of the session)', () => {
    expect(decideAppIcon('signedOut', null)).toEqual({ kind: 'keep' });
    expect(decideAppIcon('loading', null)).toEqual({ kind: 'keep' });
    expect(decideAppIcon('signedIn', null)).toEqual({ kind: 'keep' });
  });
});

describe('applyAppIcon', () => {
  it('sets the icon when it differs', async () => {
    const api = fakeApi(null);
    expect(await applyAppIcon({ kind: 'set', name: 'Dog03' }, api)).toBe(true);
    expect(api.setAlternateAppIcon).toHaveBeenCalledWith('Dog03');
  });
  it('is a no-op when unchanged (avoids the iOS alert)', async () => {
    const api = fakeApi('Dog03');
    expect(await applyAppIcon({ kind: 'set', name: 'Dog03' }, api)).toBe(false);
    expect(api.setAlternateAppIcon).not.toHaveBeenCalled();
    const def = fakeApi(null);
    expect(await applyAppIcon({ kind: 'reset' }, def)).toBe(false);
    expect(def.setAlternateAppIcon).not.toHaveBeenCalled();
  });
  it('resets to default when a preset icon is active', async () => {
    const api = fakeApi('Dog03');
    expect(await applyAppIcon({ kind: 'reset' }, api)).toBe(true);
    expect(api.setAlternateAppIcon).toHaveBeenCalledWith(null);
  });
  it('keep does nothing; unsupported or missing module does nothing', async () => {
    const api = fakeApi('Dog03');
    expect(await applyAppIcon({ kind: 'keep' }, api)).toBe(false);
    const unsupported = fakeApi(null, false);
    expect(await applyAppIcon({ kind: 'set', name: 'Dog01' }, unsupported)).toBe(false);
    expect(unsupported.setAlternateAppIcon).not.toHaveBeenCalled();
    expect(await applyAppIcon({ kind: 'set', name: 'Dog01' }, null)).toBe(false);
  });
  it('swallows native errors', async () => {
    const api = fakeApi(null);
    api.setAlternateAppIcon.mockRejectedValueOnce(new Error('denied'));
    await expect(applyAppIcon({ kind: 'set', name: 'Dog02' }, api)).resolves.toBe(false);
  });
});

describe('requestAppIcon', () => {
  /** Lets the queued request reach the native call. */
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  /** An api that remembers the icon it was given, like the phone does. */
  function liveApi(start: string | null = null) {
    let current = start;
    const calls: (string | null)[] = [];
    let release: (() => void) | null = null;
    const api: AlternateIconsApi = {
      supportsAlternateIcons: true,
      getAppIconName: () => current,
      setAlternateAppIcon: jest.fn(async (n: string | null) => {
        calls.push(n);
        if (calls.length === 1) await new Promise<void>((r) => (release = r));
        current = n;
        return n;
      }),
    };
    return { api, calls, current: () => current, release: () => release?.() };
  }

  it('waits for the change before it and drops the ones a newer request replaced', async () => {
    const p = liveApi();
    const first = requestAppIcon({ kind: 'set', name: 'Dog01' }, p.api, 0);
    await flush(); // the first change is now in flight
    const second = requestAppIcon({ kind: 'set', name: 'Dog02' }, p.api, 0);
    const third = requestAppIcon({ kind: 'set', name: 'Dog03' }, p.api, 0);
    await flush();
    expect(p.calls).toEqual(['Dog01']); // the others wait their turn
    p.release();
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(await third).toBe(true);
    expect(p.calls).toEqual(['Dog01', 'Dog03']);
    expect(p.current()).toBe('Dog03');
  });

  it('tries once more after a failure', async () => {
    let current: string | null = null;
    const set = jest
      .fn<Promise<string | null>, [string | null]>()
      .mockRejectedValueOnce(new Error('busy'))
      .mockImplementation(async (n) => (current = n));
    const api: AlternateIconsApi = { supportsAlternateIcons: true, getAppIconName: () => current, setAlternateAppIcon: set };
    expect(await requestAppIcon({ kind: 'set', name: 'Dog05' }, api, 0)).toBe(true);
    expect(set).toHaveBeenCalledTimes(2);
    expect(current).toBe('Dog05');
  });

  it('gives up after the second failure without throwing', async () => {
    const api = fakeApi();
    api.setAlternateAppIcon.mockRejectedValue(new Error('busy'));
    await expect(requestAppIcon({ kind: 'set', name: 'Dog06' }, api, 0)).resolves.toBe(false);
    expect(api.setAlternateAppIcon).toHaveBeenCalledTimes(2);
  });

  it('keep does not cancel a change that is waiting', async () => {
    const p = liveApi();
    const first = requestAppIcon({ kind: 'set', name: 'Dog01' }, p.api, 0);
    await flush();
    const second = requestAppIcon({ kind: 'set', name: 'Dog04' }, p.api, 0);
    expect(await requestAppIcon({ kind: 'keep' }, p.api, 0)).toBe(false);
    p.release();
    await first;
    expect(await second).toBe(true);
    expect(p.current()).toBe('Dog04');
  });
});
