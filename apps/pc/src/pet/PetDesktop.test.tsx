/** Tarry's side of the dog: its window, what it is told and what it reports. */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { petVaultKey, TarryError } from '@tarry/client';
import { createMockClient } from '../data/mock/client';
import { MOCK_USER_ID } from '../data/mock/seed';
import { createBrowserNative, type NativeApi } from '../native/bridge';
import { renderApp, type RenderAppOptions } from '../test/render';
import type { PetDid } from './petMessages';
import { PET_SWITCH_KEY } from './petSwitch';

const SHOW = '바탕화면에 강아지 보이기';
const FAILED = '강아지를 부르지 못했어요';

function dogNative(platform: 'macos' | 'windows' = 'windows') {
  const heard = new Set<(did: PetDid) => void>();
  const native = {
    ...createBrowserNative(),
    kind: 'tauri' as NativeApi['kind'],
    platform: async () => platform,
    petOpen: vi.fn<NativeApi['petOpen']>(async () => {}),
    petClose: vi.fn<NativeApi['petClose']>(async () => {}),
    petLook: vi.fn<NativeApi['petLook']>(async () => {}),
    showMain: vi.fn(async () => undefined),
    onPetDid: vi.fn(async (listener: (did: PetDid) => void) => {
      heard.add(listener);
      return () => void heard.delete(listener);
    }),
  } satisfies NativeApi;
  const did = (what: PetDid) => act(async () => heard.forEach((l) => l(what)));
  return { native, did, listening: () => heard.size };
}

const looks = (native: ReturnType<typeof dogNative>['native']) => native.petLook.mock.calls.map(([look]) => look);
const switchOf = () => screen.getByRole('switch', { name: SHOW });
const stored = () => localStorage.getItem(PET_SWITCH_KEY);
const record = () => (JSON.parse(localStorage.getItem(petVaultKey(MOCK_USER_ID)) ?? 'null') as { record: Record<string, unknown> } | null)?.record;
/** Long enough for anything that was going to happen. */
const settled = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

const start = (native: NativeApi, opts: RenderAppOptions = {}) => renderApp({ route: '/settings', native, ...opts });

/** Renders with the switch already on. */
function startOn(opts: RenderAppOptions = {}) {
  const dog = dogNative();
  localStorage.clear();
  localStorage.setItem(PET_SWITCH_KEY, '1');
  return { ...start(dog.native, { keepStorage: true, ...opts }), ...dog };
}

afterEach(() => vi.restoreAllMocks());

describe('the switch and the window', () => {
  it('is off at first and comes back after a restart', async () => {
    const { native } = dogNative('windows');
    const first = start(native);
    await settled();
    expect(native.petOpen).not.toHaveBeenCalled();
    expect(switchOf()).not.toBeChecked();

    await first.user.click(switchOf());
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(1));
    first.unmount();
    // the window goes with the app
    await waitFor(() => expect(native.petClose).toHaveBeenCalled());

    start(native, { keepStorage: true });
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(2));
    expect(switchOf()).toBeChecked();
  });

  it('is on at first on a Mac, and stays off once switched off', async () => {
    const { native } = dogNative('macos');
    const first = start(native);
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(1));
    expect(switchOf()).toBeChecked();
    expect(stored()).toBeNull();

    await first.user.click(switchOf());
    await waitFor(() => expect(native.petClose).toHaveBeenCalled());
    expect(stored()).toBe('0');
    first.unmount();

    start(native, { keepStorage: true });
    await settled();
    expect(switchOf()).not.toBeChecked();
    expect(native.petOpen).toHaveBeenCalledTimes(1);
  });

  it('is off in a browser, whatever platform the stand-in names', async () => {
    const native = { ...createBrowserNative(), petOpen: vi.fn(async () => undefined) };
    start(native);
    await settled();
    expect(switchOf()).not.toBeChecked();
    expect(native.petOpen).not.toHaveBeenCalled();
  });

  it('opens nothing and reads no puppy when signed out', async () => {
    const { native } = dogNative('macos');
    start(native, { route: '/auth', mock: { signedIn: false } });
    await settled();
    expect(native.petOpen).not.toHaveBeenCalled();
    expect(record()).toBeUndefined();
  });

  it('keeps no record of a puppy while the switch is off', async () => {
    start(dogNative('windows').native);
    await settled();
    expect(record()).toBeUndefined();
  });

  it('closes at sign-out and keeps the switch', async () => {
    const { native, client, listening } = startOn();
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(1));
    await act(() => client.auth.signOut());
    await waitFor(() => expect(native.petClose).toHaveBeenCalledTimes(1));
    expect(stored()).toBe('1');
    expect(listening()).toBe(0);
  });

  it('a quick off, on and off ends closed, one call at a time', async () => {
    const dog = dogNative('windows');
    const calls: string[] = [];
    let running = 0;
    let most = 0;
    const slow = (name: string) =>
      vi.fn<() => Promise<void>>(async () => {
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 10));
        calls.push(name);
        running--;
      });
    dog.native.petOpen = slow('open');
    dog.native.petClose = slow('close');
    const { user } = start(dog.native);
    await user.click(switchOf());
    await waitFor(() => expect(calls).toEqual(['open']));
    await user.click(switchOf());
    await user.click(switchOf());
    await user.click(switchOf());
    await settled();
    await settled();
    expect(calls.at(-1)).toBe('close');
    expect(most).toBe(1);
    expect(stored()).toBe('0');
  });

  it('a window that cannot be opened turns the switch off and says so', async () => {
    const dog = dogNative('macos');
    dog.native.petOpen = vi.fn(async () => {
      throw new Error('no window for you');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const first = start(dog.native);
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    await waitFor(() => expect(switchOf()).not.toBeChecked());
    expect(stored()).toBe('0');
    expect(screen.queryByText(/no window for you/)).not.toBeInTheDocument();
    first.unmount();

    // the next start does not try again, although a Mac starts with the dog out
    start(dog.native, { keepStorage: true });
    await settled();
    expect(dog.native.petOpen).toHaveBeenCalledTimes(1);
  });

  it('a dog that cannot start is handled like a window that cannot be opened', async () => {
    const { native, did } = startOn();
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(1));
    await did('failed');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    await waitFor(() => expect(native.petClose).toHaveBeenCalled());
    expect(stored()).toBe('0');
    expect(switchOf()).not.toBeChecked();
    await settled();
    expect(native.petOpen).toHaveBeenCalledTimes(1);
  });
});

describe('what the two windows say', () => {
  it('the look is sent even if the dog never says it is ready', async () => {
    const { native } = startOn();
    await waitFor(() => expect(looks(native).at(-1)).toEqual({ scale: 0.6, feed: 'feed', wearing: [] }));
  });

  it('the look is sent again when the dog is ready', async () => {
    const { native, did } = startOn();
    await waitFor(() => expect(native.petLook).toHaveBeenCalled());
    await settled();
    native.petLook.mockClear();
    await did('ready');
    expect(looks(native)).toEqual([{ scale: 0.6, feed: 'feed', wearing: [] }]);
  });

  it('a grown dog is sent at its size', async () => {
    const { native } = startOn({ mock: { pet: { careDays: 400 } } });
    await waitFor(() => expect(looks(native).at(-1)?.scale).toBe(1));
  });

  it('a meal reported by the dog is counted once and the dog hears the new look', async () => {
    const { native, did } = startOn();
    await waitFor(() => expect(looks(native).at(-1)?.feed).toBe('feed'));
    await did('feed');
    await waitFor(() => expect(looks(native).at(-1)?.feed).toBe('treat'));
    expect(record()).toMatchObject({ treats: 3, fedOn: expect.any(String) });
  });

  it('two meals reported in a row count one', async () => {
    const dog = dogNative();
    localStorage.clear();
    localStorage.setItem(PET_SWITCH_KEY, '1');
    const client = createMockClient({ signedIn: true, streamDelayMs: 0 });
    const care = vi.spyOn(client.pet, 'care');
    start(dog.native, { client, keepStorage: true });
    await waitFor(() => expect(looks(dog.native).at(-1)?.feed).toBe('feed'));
    await act(async () => {
      await dog.did('feed');
      await dog.did('feed');
    });
    await waitFor(() => expect(looks(dog.native).at(-1)?.feed).toBe('treat'));
    await settled();
    expect(care).toHaveBeenCalledTimes(1);
  });

  it('a treat with none left counts nothing', async () => {
    const dog = dogNative();
    localStorage.clear();
    localStorage.setItem(PET_SWITCH_KEY, '1');
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const client = createMockClient({ signedIn: true, pet: { treats: 0, treatsOn: day, fedOn: day } });
    const care = vi.spyOn(client.pet, 'care');
    start(dog.native, { client, keepStorage: true });
    await waitFor(() => expect(looks(dog.native).at(-1)).toMatchObject({ feed: null }));
    dog.native.petLook.mockClear();
    await dog.did('treat');
    await waitFor(() => expect(dog.native.petLook).toHaveBeenCalled());
    expect(care).not.toHaveBeenCalled();
  });

  it('play is counted', async () => {
    const { native, did } = startOn();
    await waitFor(() => expect(native.petLook).toHaveBeenCalled());
    await did('play');
    await waitFor(() => expect(record()?.playedOn).toEqual(expect.any(String)));
  });

  it('a care that cannot be counted is said in the app’s words', async () => {
    const dog = dogNative();
    localStorage.clear();
    localStorage.setItem(PET_SWITCH_KEY, '1');
    const client = createMockClient({ signedIn: true });
    vi.spyOn(client.pet, 'care').mockRejectedValue(new TarryError('pet_offline', 'fetch failed: ECONNRESET'));
    start(dog.native, { client, keepStorage: true });
    await waitFor(() => expect(dog.native.petLook).toHaveBeenCalled());
    await dog.did('feed');
    expect(await screen.findByText('연결되면 돌볼 수 있어요')).toBeInTheDocument();
    expect(screen.queryByText(/ECONNRESET/)).not.toBeInTheDocument();
  });

  it('open shows Tarry and stays in it', async () => {
    const { native, did } = startOn();
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(1));
    await did('open');
    expect(native.showMain).toHaveBeenCalledTimes(1);
    await settled();
    // the window of the dog stays out over the change of screen
    expect(native.petClose).not.toHaveBeenCalled();
  });

  it('send home turns off the switch that Settings shows', async () => {
    const { native, did } = startOn();
    await waitFor(() => expect(switchOf()).toBeChecked());
    await waitFor(() => expect(native.petOpen).toHaveBeenCalledTimes(1));
    await did('home');
    expect(switchOf()).not.toBeChecked();
    expect(stored()).toBe('0');
    await waitFor(() => expect(native.petClose).toHaveBeenCalledTimes(1));
    cleanup();
  });
});
