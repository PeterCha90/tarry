/** The floor as the app keeps it: the window's box and the work area come from the system. */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app/App';
import { AppProviders } from '../app/AppProviders';
import { setOnboardingInProgress } from '../app/onboardingFlag';
import { createMockClient } from '../data/mock/client';
import { createBrowserNative, type NativeApi } from '../native/bridge';
import { renderApp, type RenderAppOptions } from '../test/render';
import { PET_SWITCH_KEY } from './petSwitch';

const system = vi.hoisted(() => ({
  box: { x: 0, y: 25, width: 1440, height: 800 },
  fullscreen: false,
  scale: 2,
  reads: 0,
  changed: new Set<() => void>(),
}));
vi.mock('@tauri-apps/api/window', () => {
  const listen = async (l: () => void) => {
    system.changed.add(l);
    return () => void system.changed.delete(l);
  };
  return {
    getCurrentWindow: () => ({
      innerPosition: async () => (system.reads++, { x: system.box.x * system.scale, y: system.box.y * system.scale }),
      innerSize: async () => ({ width: system.box.width * system.scale, height: system.box.height * system.scale }),
      scaleFactor: async () => system.scale,
      isFullscreen: async () => system.fullscreen,
      onMoved: listen,
      onResized: listen,
    }),
  };
});

const floor = () => document.documentElement.style.getPropertyValue('--pet-floor');
const moved = () => act(async () => system.changed.forEach((l) => l()));
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

function native(): NativeApi {
  return {
    ...createBrowserNative(),
    kind: 'tauri' as NativeApi['kind'],
    platform: async () => 'windows',
    petArea: async () => ({ x: 0, y: 25, width: 1440, height: 800, perches: false }),
    onPetDid: async () => () => {},
    petOpen: vi.fn(async () => undefined),
  };
}

/** A grown dog unless told otherwise, and the switch as given. */
function start(on = true, opts: RenderAppOptions = {}) {
  localStorage.clear();
  localStorage.setItem(PET_SWITCH_KEY, on ? '1' : '0');
  return renderApp({ route: '/todo', native: native(), keepStorage: true, mock: { pet: { careDays: 180 } }, ...opts });
}

beforeEach(() => {
  Object.assign(system, { box: { x: 0, y: 25, width: 1440, height: 800 }, fullscreen: false, scale: 2, reads: 0 });
  system.changed.clear();
  vi.stubGlobal('innerWidth', 1440);
});
afterEach(() => vi.unstubAllGlobals());

describe('the floor in Tarry’s window', () => {
  it('the shell leaves the floor free', async () => {
    start();
    await waitFor(() => expect(floor()).toBe('160px'));
  });

  it('is lower for a puppy', async () => {
    start(true, { mock: {} });
    await waitFor(() => expect(floor()).toBe('96px'));
  });

  it('is counted in the zoomed page’s own px', async () => {
    vi.stubGlobal('innerWidth', 960); // zoomed to 150 %
    start();
    await waitFor(() => expect(floor()).toBe('107px'));
  });

  it('follows the window, at most every 100 ms', async () => {
    start();
    await waitFor(() => expect(floor()).toBe('160px'));
    await wait(120);
    const before = system.reads;
    system.box = { x: 100, y: 100, width: 1440, height: 600 };
    for (let i = 0; i < 20; i++) await moved();
    await waitFor(() => expect(floor()).toBe('35px'));
    await wait(150);
    expect(system.reads - before).toBeLessThanOrEqual(2);
  });

  it('is nothing in full screen', async () => {
    start();
    await waitFor(() => expect(floor()).toBe('160px'));
    system.fullscreen = true;
    await moved();
    await waitFor(() => expect(floor()).toBe(''));
  });

  it('comes and goes with the switch, and goes with the sign-out', async () => {
    const { user, client } = start(false, { route: '/settings' });
    await wait(30);
    expect(floor()).toBe('');
    expect(system.changed.size).toBe(0);
    const dog = screen.getByRole('switch', { name: '바탕화면에 강아지 보이기' });
    await user.click(dog);
    await waitFor(() => expect(floor()).toBe('160px'));
    await user.click(dog);
    await waitFor(() => expect(floor()).toBe(''));
    await user.click(dog);
    await waitFor(() => expect(floor()).toBe('160px'));
    await act(() => client.auth.signOut());
    await waitFor(() => expect(floor()).toBe(''));
    expect(system.changed.size).toBe(0);
  });

  it('is nothing in the browser', async () => {
    start(true, { native: createBrowserNative() });
    await wait(30);
    expect(floor()).toBe('');
  });
});

describe('the floor without a dog out', () => {
  it('is not kept while the window is still being opened, and is once it is', async () => {
    let opened!: () => void;
    const dogs = { ...native(), petOpen: vi.fn(() => new Promise<undefined>((resolve) => (opened = () => resolve(undefined)))) };
    start(true, { native: dogs });
    await waitFor(() => expect(dogs.petOpen).toHaveBeenCalled());
    await wait(150);
    expect(floor()).toBe('');
    await act(async () => opened());
    await waitFor(() => expect(floor()).toBe('160px'));
  });

  it('is not kept when the window cannot be opened', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dogs = { ...native(), petOpen: vi.fn(async () => Promise.reject(new Error('no window'))) };
    start(true, { native: dogs });
    await waitFor(() => expect(localStorage.getItem(PET_SWITCH_KEY)).toBe('0'));
    await wait(150);
    expect(floor()).toBe('');
    quiet.mockRestore();
  });

  it('goes when the dog gives up, even if its window cannot be closed', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    let report!: (did: string) => void;
    const dogs: NativeApi = {
      ...native(),
      onPetDid: async (listener) => {
        report = listener as (did: string) => void;
        return () => {};
      },
      petClose: () => Promise.reject(new Error('stuck')),
    };
    start(true, { native: dogs });
    await waitFor(() => expect(floor()).toBe('160px'));
    await act(async () => report('failed'));
    await waitFor(() => expect(floor()).toBe(''));
    quiet.mockRestore();
  });
});

describe('first-run steps', () => {
  it('the dog comes out only after them', async () => {
    const dogs = { ...native(), platform: async () => 'macos' as const };
    localStorage.clear();
    setOnboardingInProgress(true);
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'none' });
    const user = userEvent.setup();
    render(
      <AppProviders client={client} native={dogs}>
        <MemoryRouter initialEntries={['/']}>
          <App />
        </MemoryRouter>
      </AppProviders>,
    );
    await user.click(await screen.findByRole('button', { name: '시작하기' }));
    await wait(30);
    expect(dogs.petOpen).not.toHaveBeenCalled();
    expect(floor()).toBe('');
    await user.click(screen.getByRole('button', { name: '다음' }));
    await waitFor(() => expect(dogs.petOpen).toHaveBeenCalledTimes(1));
  });
});
