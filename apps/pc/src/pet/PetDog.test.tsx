/** The wiring of the play in the component, with a pretend dog, scene, window and pointer. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement, RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dog3D } from '@tarry/pet/dog3d';
import type { DogRig } from './Pet3DCanvas';
import { createClickThrough } from './clickThrough';
import { PetDog } from './PetDog';
import type { PetLook } from './petMessages';
import type { PetArea } from './workArea';

const fake = vi.hoisted(() => ({
  frames: [] as unknown[],
  ignores: [] as boolean[],
  onFrame: null as null | ((dog: unknown, dt: number) => number),
  notify: null as null | (() => void),
  pointerFail: null as unknown,
  pointer: { x: 0, y: 0 } as { x: number; y: number } | null,
  fetches: [] as { finished: boolean }[],
  treats: [] as { finished: boolean }[],
  failFetch: 0,
  failTreat: false,
  broken: false,
  calls: [] as string[],
  said: [] as unknown[][],
  places: [] as { x: number; y: number }[],
  hiddenByApp: false,
  slow: null as null | { current: boolean },
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (command: string, frame: unknown) => {
    fake.calls.push(command);
    if (command === 'pet_frame') fake.frames.push(frame);
    if (command === 'pet_window_rects') return [];
    if (command === 'pet_hidden_by_app') return fake.hiddenByApp;
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async (...args: unknown[]) => void fake.said.push(args),
  listen: async () => () => {},
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setIgnoreCursorEvents: async (on: boolean) => void fake.ignores.push(on),
    setFocusable: async () => {},
    setFocus: async () => {},
    setPosition: async (at: { x: number; y: number }) => void fake.places.push({ x: at.x, y: at.y }),
  }),
}));
vi.mock('./pointer', () => ({
  watchPointer: (onFail: (e: unknown) => void) => {
    fake.pointerFail = onFail;
    return { read: () => fake.pointer, stop: () => {} };
  },
}));
vi.mock('./petNotify', () => ({
  onPetNotify: (bark: () => void) => {
    fake.notify = bark;
    return () => {};
  },
}));
vi.mock('@tarry/pet/dog3d', async () => {
  const { Group, Vector3 } = await import('three');
  const sequence = () => {
    const s = {
      object: new Group(),
      finished: false,
      update: () => {
        if (fake.broken) throw new Error('broken sequence');
      },
      cancel: () => (s.finished = true),
      dispose: () => {},
    };
    return s;
  };
  return {
    createBoomerangMesh: () => ({ object: new Group(), middle: new Vector3(), halfThickness: 0.02, span: 0.5 }),
    createFetch: () => {
      if (fake.failFetch-- > 0) throw new Error('no fetch');
      const s = sequence();
      fake.fetches.push(s);
      return s;
    },
    createTreatToss: () => {
      if (fake.failTreat) throw new Error('no treat');
      const s = sequence();
      fake.treats.push(s);
      return s;
    },
    disposeProp: () => {},
    flingThrow: () => ({ x: 4, y: 2, z: 0 }),
  };
});
vi.mock('./Pet3DCanvas', async () => {
  const { Scene, Vector3 } = await import('three');
  const dog = {
    root: { scale: new Vector3(1, 1, 1), position: new Vector3() },
    action: 'idle',
    walkSpeed: 1,
    groundReach: 0.8,
    size: { height: 1.8, length: 2 },
    grip: { high: 1.2, low: 0.7 },
    update: () => {},
    setAction: () => {},
    setTravel: () => {},
    setHeading: () => {},
    lookAt: () => {},
    drag: () => {},
  };
  /** 90 px to a unit; the dog's feet are at (85, 150). */
  const rig = {
    scene: new Scene(),
    dog,
    view: { unit: 90, owner: { x: 0, y: 2, z: 8 }, rowOf: (y: number) => 150 - 90 * y, pointAt: () => ({ x: 0, y: 0, z: 2 }) },
    setView: () => {},
    render: () => {},
    touches: (x: number, y: number) => x >= 45 && x <= 125 && y >= 40 && y <= 120,
    project: (p: { x: number; y: number }) => ({ x: 85 + 90 * p.x, y: 150 - 90 * p.y }),
    atDepth: (x: number, y: number, z: number) => ({ x: (x - 85) / 90, y: (150 - y) / 90, z }),
  };
  return {
    Pet3DCanvas: ({ onFrame, rig: ref, slow }: { onFrame: (dog: Dog3D, dt: number) => number | null; rig: RefObject<DogRig | null>; slow: { current: boolean } }) => {
      fake.slow = slow;
      ref.current = rig as unknown as DogRig;
      fake.onFrame = onFrame as unknown as typeof fake.onFrame;
      (fake as unknown as { dog: unknown }).dog = dog;
      return <canvas />;
    },
  };
});

const area: PetArea = { x: 0, y: 0, width: 1400, height: 800, perches: true };
const look: PetLook = { scale: 1, feed: 'feed', wearing: [] };
const theDog = () => (fake as unknown as { dog: { root: { scale: { x: number } } } }).dog;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Frames of the page, with time in between for the window to change. */
async function frames(n = 1, ms = 2) {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      fake.onFrame!((fake as unknown as { dog: unknown }).dog, 0.05);
      await sleep(ms);
    });
  }
}
const settle = () => frames(20, 15);

let stage: HTMLElement;
let rerender: (ui: ReactElement) => void;
let through: ReturnType<typeof createClickThrough>;
const show = (props: { area?: PetArea; look?: PetLook } = {}) => {
  const ui = <PetDog area={props.area ?? area} look={props.look ?? look} clickThrough={through} onFail={() => {}} />;
  act(() => rerender(ui));
};
const send = (type: string, x: number, y: number, more: Record<string, unknown> = {}) =>
  act(() => {
    fireEvent(
      stage.querySelector('canvas')!,
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, screenX: 700 + x, screenY: 600 + y, ...more }),
    );
  });
const onDog = [85, 80] as const;
const menu = () => screen.queryByRole('menu');
const lastFrame = () => fake.frames.at(-1) as { width: number } | undefined;

async function openMenu() {
  await send('contextmenu', ...onDog, { button: 2 });
  await settle();
}
async function play() {
  await openMenu();
  fireEvent.click(screen.getByText('놀아 주기'));
  await settle();
}
/** Takes the boomerang and flicks it. It waits in front of the dog: in the stage at the same place as on the dog's canvas. */
async function flick() {
  const at = { x: 85, y: 121 };
  await send('pointerdown', at.x, at.y);
  for (let i = 1; i <= 6; i++) {
    await act(() => sleep(12));
    await send('pointermove', at.x - i * 30, at.y - i * 12);
  }
  await send('pointerup', at.x - 180, at.y - 72);
}

beforeEach(async () => {
  Object.assign(fake, { frames: [], ignores: [], fetches: [], failFetch: 0, failTreat: false, broken: false, treats: [], calls: [], said: [], places: [], hiddenByApp: false });
  fake.pointer = { x: 5, y: 5 };
  localStorage.clear();
  HTMLElement.prototype.setPointerCapture = () => {};
  through = createClickThrough();
  const view = render(<PetDog area={area} look={look} clickThrough={through} onFail={() => {}} />);
  const { container } = view;
  rerender = view.rerender;
  stage = container.firstElementChild as HTMLElement;
  await frames(3);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('fetching, again and again', () => {
  it('can be thrown a second time, and the frames go on', async () => {
    // An error in a frame is contained and only logged, so the log is what tells.
    const log = vi.spyOn(console, 'error');
    await play();
    await flick();
    expect(fake.fetches).toHaveLength(1);
    await frames(3);
    fake.fetches[0]!.finished = false;
    act(() => {
      const first = fake.fetches[0]!;
      (first as unknown as { update: () => void }).update = () => (first.finished = true);
    });
    await frames(3);
    await flick();
    expect(fake.fetches).toHaveLength(2);
    await frames(3);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('the menu and the hand', () => {
  it('does not open while the dog is dragged', async () => {
    await send('pointerdown', ...onDog);
    await send('pointermove', 85, 20);
    await frames(5);
    await send('contextmenu', 85, 80, { button: 2 });
    await settle();
    expect(menu()).toBeNull();
    // The hand still has it, and letting go puts it down.
    await send('pointerup', 85, 20);
    await settle();
    await openMenu();
    expect(menu()).not.toBeNull();
  });

  it('nor in the moment between the drag beginning and the next frame', async () => {
    await send('pointerdown', ...onDog);
    await send('pointermove', 85, 20);
    await send('contextmenu', 85, 80, { button: 2 });
    await settle();
    expect(menu()).toBeNull();
  });

  it('ctrl and a click opens it, and the dog is not left in the hand', async () => {
    await send('pointerdown', ...onDog, { ctrlKey: true });
    await send('contextmenu', ...onDog, { ctrlKey: true });
    await send('pointerup', ...onDog, { ctrlKey: true });
    await settle();
    expect(menu()).not.toBeNull();
  });

  it('opened while the window is on its way back, it finds the window small first', async () => {
    await play();
    fireEvent.keyDown(window, { key: 'Escape' });
    // The camera is still coming forward: the window is still wide.
    expect(lastFrame()!.width).toBeGreaterThan(400);
    await openMenu();
    expect(menu()).not.toBeNull();
    const widths = fake.frames.map((f) => (f as { width: number }).width);
    expect(widths.slice(-2)).toEqual([170, 344]);
  });
});

describe('when something goes wrong', () => {
  it('a sequence that throws leaves a small window that lets clicks through, and says so once', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await openMenu();
    fireEvent.click(screen.getByText('밥 주기'));
    await settle();
    fake.broken = true;
    await settle();
    expect(lastFrame()!.width).toBe(170);
    expect(fake.ignores.at(-1)).toBe(true);
    expect(log.mock.calls.length).toBe(1);
  });

  it('a treat that cannot be made leaves nothing going on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The error goes on up out of the click handler: it is expected here, and must not fail the run.
    const raised: unknown[] = [];
    const expected = (event: ErrorEvent) => {
      raised.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', expected);
    fake.failTreat = true;
    await openMenu();
    fireEvent.click(screen.getByText('밥 주기'));
    await settle();
    window.removeEventListener('error', expected);
    expect(raised).toEqual([new Error('no treat')]);
    expect(lastFrame()!.width).toBe(170);
    await openMenu();
    expect(menu()).not.toBeNull();
  });
});

describe('a notification during play', () => {
  it('is delivered when the play is over', async () => {
    const mind = await import('./life');
    const heard = vi.spyOn(mind, 'notify');
    await play();
    act(() => fake.notify!());
    await frames(3);
    expect(heard).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    await settle();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

/** The treat on its way is over at the next frame. */
const eaten = (treat: { finished: boolean }) => Object.assign(treat, { update: () => (treat.finished = true) });

describe('what Tarry is told', () => {
  it('with nothing left to give, feed is disabled', async () => {
    show({ look: { ...look, feed: null } });
    await openMenu();
    const item = screen.getByRole('menuitem', { name: '밥 주기' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
    await settle();
    expect(menu()).not.toBeNull();
    expect(fake.said).toEqual([]);
    expect(fake.treats).toHaveLength(0);
  });

  it('reports the meal once, after the toss has started', async () => {
    await openMenu();
    fireEvent.click(screen.getByText('밥 주기'));
    await settle();
    expect(fake.treats).toHaveLength(1);
    expect(fake.said).toEqual([]);
    eaten(fake.treats[0]!);
    await settle();
    expect(fake.said).toEqual([['main', 'pet-did', 'feed']]);
  });

  it('says a treat when a treat was given, whatever the look says by then', async () => {
    show({ look: { ...look, feed: 'treat' } });
    await openMenu();
    fireEvent.click(screen.getByText('밥 주기'));
    await settle();
    show({ look: { ...look, feed: null } });
    eaten(fake.treats[0]!);
    await settle();
    expect(fake.said).toEqual([['main', 'pet-did', 'treat']]);
  });

  it('reports play when the boomerang is fetched', async () => {
    await play();
    await flick();
    expect(fake.said).toEqual([]);
    eaten(fake.fetches[0]!);
    await settle();
    expect(fake.said).toEqual([['main', 'pet-did', 'play']]);
  });

  it('send home and open home report home and open', async () => {
    for (const [name, did] of [['강아지 집 열기', 'open'], ['집에 들여보내기', 'home']] as const) {
      await openMenu();
      expect(screen.getAllByRole('menuitem')).toHaveLength(4);
      fireEvent.click(screen.getByRole('menuitem', { name }));
      await settle();
      expect(menu()).toBeNull();
      expect(fake.said.at(-1)).toEqual(['main', 'pet-did', did]);
    }
    expect(fake.said).toHaveLength(2);
  });
});

describe('its size and its floor', () => {
  it('a smaller dog is drawn smaller and stands on the same floor', async () => {
    await frames(3);
    const grown = fake.places.at(-1)!;
    expect(theDog().root.scale.x).toBe(1);
    show({ look: { ...look, scale: 0.6 } });
    await frames(10);
    expect(theDog().root.scale.x).toBeCloseTo(0.6);
    expect(fake.places.at(-1)!.y).toBe(grown.y);
    expect(grown.y).toBe(800 - 170);
  });

  it('moves to the new floor when the work area changes', async () => {
    await frames(3);
    expect(fake.places.at(-1)!.y).toBe(630);
    show({ area: { ...area, height: 700 } });
    await frames(3);
    expect(fake.places.at(-1)!.y).toBe(530);
  });

  it('does not ask for windows where it cannot stand on them', async () => {
    cleanup();
    fake.calls = [];
    const view = render(<PetDog area={{ ...area, perches: false }} look={look} clickThrough={createClickThrough()} onFail={() => {}} />);
    stage = view.container.firstElementChild as HTMLElement;
    await frames(20, 30);
    expect(fake.calls).not.toContain('pet_window_rects');
    expect(fake.calls).toContain('pet_hidden_by_app');
    // It walks all the same.
    expect(fake.places.length).toBeGreaterThan(0);
  });

  it('is hidden and lets clicks through while an app has the whole screen', async () => {
    cleanup();
    fake.hiddenByApp = true;
    fake.ignores = [];
    const view = render(<PetDog area={{ ...area, perches: false }} look={look} clickThrough={createClickThrough()} onFail={() => {}} />);
    stage = view.container.firstElementChild as HTMLElement;
    await frames(3);
    expect(stage.style.visibility).toBe('hidden');
    expect(fake.ignores.at(-1)).toBe(true);
    const placed = fake.places.length;
    await frames(5);
    expect(fake.places.length).toBe(placed);
    // Nor is anything drawn of it.
    expect(fake.onFrame!((fake as unknown as { dog: unknown }).dog, 0.05)).toBeNull();
  });
});

describe('drawing less', () => {
  it('only while it rests and no pointer is near', async () => {
    const mind = await import('./mind');
    vi.spyOn(mind, 'stepMind').mockImplementation((s) => ({ ...s, mood: 'resting' }));
    fake.pointer = { x: 5000, y: 5000 };
    await frames(3);
    expect(fake.slow!.current).toBe(true);
    fake.pointer = { x: fake.places.at(-1)!.x + 85, y: fake.places.at(-1)!.y + 85 };
    await frames(3);
    expect(fake.slow!.current).toBe(false);
  });
});

describe('the clicks', () => {
  it('go through while nothing tells where the pointer is, and only the dog takes them', async () => {
    fake.pointer = null;
    await frames(3);
    expect(fake.ignores.at(-1)).toBe(true);
    // On the dog, in the small window.
    const at = fake.places.at(-1)!;
    fake.pointer = { x: at.x + onDog[0], y: at.y + onDog[1] };
    await frames(3);
    expect(fake.ignores.at(-1)).toBe(false);
  });
});

it('passes on that the pointer cannot be seen', () => {
  const onFail = () => {};
  cleanup();
  render(<PetDog area={area} look={look} clickThrough={createClickThrough()} onFail={onFail} />);
  expect(fake.pointerFail).toBe(onFail);
});
