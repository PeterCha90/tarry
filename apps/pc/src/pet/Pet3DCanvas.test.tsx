/** The canvas with a pretend renderer and loader: what it does when the model cannot be shown, and when it draws. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pet3DCanvas, type DogRig } from './Pet3DCanvas';

const fake = vi.hoisted(() => ({ renders: 0, load: null as null | (() => Promise<unknown>) }));
vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    getContext() {
      return {};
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
  return { createDog3D: () => ({ root: new Group(), size: { length: 2 }, heading: 0 }) };
});

let tick: ((now: number) => void) | null = null;
beforeEach(() => {
  fake.renders = 0;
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
  render(<Pet3DCanvas size={170} onFrame={onFrame} onFail={onFail} rig={{ current: null as DogRig | null }} slow={{ current: false }} className="" />);
  await act(async () => {});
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
});
