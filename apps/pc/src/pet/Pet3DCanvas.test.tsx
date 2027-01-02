/** The canvas with a pretend renderer and loader: what it does when the model cannot be shown, and when it draws. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTEXT_WAIT_MS, Pet3DCanvas, type DogRig } from './Pet3DCanvas';

const fake = vi.hoisted(() => ({ renders: 0, lost: false, solid: true, load: null as null | (() => Promise<unknown>) }));
vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    getContext() {
      return {
        RGBA: 0,
        UNSIGNED_BYTE: 0,
        isContextLost: () => fake.lost,
        // A context that is lost leaves what it was given as it was.
        readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, into: Uint8Array) => {
          if (!fake.lost) into.fill(fake.solid ? 255 : 0);
        },
      };
    }
    getPixelRatio() {
      return 2;
    }
    render() {
      fake.renders++;
    }
    dispose() {}
  },
}));
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    register() {
      return this;
    }
    loadAsync() {
      return fake.load!();
    }
  },
}));
vi.mock('./dogModels', () => ({ DOG_URL: 'dog.glb', dressDogLook: () => {} }));
vi.mock('@tarry/pet/dog3d', async () => {
  const { Group } = await import('three');
  return { createDog3D: () => ({ root: new Group(), size: { length: 2, height: 1.8 }, heading: 0 }) };
});

let tick: ((now: number) => void) | null = null;
beforeEach(() => {
  Object.assign(fake, { renders: 0, lost: false, solid: true });
  tick = null;
  vi.stubGlobal('requestAnimationFrame', (next: (now: number) => void) => ((tick = next), 1));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createRadialGradient: () => ({ addColorStop: () => {} }),
    fillRect: () => {},
  } as unknown as null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = async (onFrame: () => number | null, onFail: (e: unknown) => void) => {
  const rig = { current: null as DogRig | null };
  const view = render(<Pet3DCanvas size={170} onFrame={onFrame} onFail={onFail} rig={rig} slow={{ current: false }} className="" />);
  await act(async () => {});
  return { ...view, rig, canvas: view.container.querySelector('canvas')! };
};
const model = async () => {
  const { Group } = await import('three');
  fake.load = async () => ({ scene: new Group() });
};
const lose = (canvas: HTMLCanvasElement) => {
  fake.lost = true;
  const event = new Event('webglcontextlost', { cancelable: true });
  canvas.dispatchEvent(event);
  return event;
};

describe('the canvas', () => {
  it('tells when the model cannot be loaded', async () => {
    const error = new Error('no model');
    fake.load = async () => {
      throw error;
    };
    const failed = vi.fn();
    await show(() => 1, failed);
    expect(failed).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('does not draw a frame with nothing to show', async () => {
    const { Group } = await import('three');
    fake.load = async () => ({ scene: new Group() });
    let shadow: number | null = null;
    const failed = vi.fn();
    await show(() => shadow, failed);
    act(() => tick!(16));
    expect(fake.renders).toBe(0);
    shadow = 1;
    act(() => tick!(32));
    expect(fake.renders).toBe(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it('finds no dog on a canvas whose context is lost, whatever was read last', async () => {
    await model();
    const { rig, canvas } = await show(() => 1, vi.fn());
    const dog = rig.current!.project({ x: 0, y: 1, z: 0 });
    expect(rig.current!.touches(dog.x, dog.y)).toBe(true);
    lose(canvas);
    expect(rig.current!.touches(dog.x, dog.y)).toBe(false);
  });

  it('does not count the wait while the page is hidden', async () => {
    await model();
    let hidden = true;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const failed = vi.fn();
    const { canvas } = await show(() => 1, failed);
    const seen = (value: boolean) => {
      hidden = !value;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    vi.useFakeTimers();
    lose(canvas);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 10);
    expect(failed).not.toHaveBeenCalled();
    seen(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 1);
    // hidden again before the wait is over: it starts anew when seen
    seen(false);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 10);
    seen(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(failed).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('fails when a lost context does not come back', async () => {
    await model();
    const failed = vi.fn();
    const { canvas } = await show(() => 1, failed);
    vi.useFakeTimers();
    expect(lose(canvas).defaultPrevented).toBe(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(failed).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('goes on when it comes back in time, and forgets it when taken away', async () => {
    await model();
    const failed = vi.fn();
    const { canvas, unmount } = await show(() => 1, failed);
    vi.useFakeTimers();
    lose(canvas);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    lose(canvas);
    unmount();
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    expect(failed).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
