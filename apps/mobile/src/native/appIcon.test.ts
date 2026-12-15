import { applyAppIcon, decideAppIcon, iconNameForPreset, type AlternateIconsApi } from './appIcon';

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
