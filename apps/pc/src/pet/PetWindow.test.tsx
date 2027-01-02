/** The page of the dog's window: it hears how the dog looks, and watches the work area. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIRST_LOOK } from './petMessages';
import { PetWindow } from './PetWindow';

const fake = vi.hoisted(() => ({
  order: [] as string[],
  said: [] as unknown[][],
  hear: null as null | ((event: { payload: unknown }) => void),
  stopped: 0,
  props: [] as { area: unknown; look: unknown }[],
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => ({ x: 0, y: 0, width: 800, height: 600, perches: false }) }));
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async (...args: unknown[]) => {
    fake.order.push('said');
    fake.said.push(args);
  },
  listen: async (event: string, hear: (event: { payload: unknown }) => void) => {
    fake.order.push(`listens ${event}`);
    fake.hear = hear;
    return () => void fake.stopped++;
  },
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setIgnoreCursorEvents: async () => {} }) }));
vi.mock('./PetDog', () => ({
  PetDog: (props: { area: unknown; look: unknown }) => {
    fake.props.push(props);
    return null;
  },
}));

afterEach(() => cleanup());

describe('the dog’s window', () => {
  it('listens for looks, then says it is ready, and passes on what it hears', async () => {
    const view = render(<PetWindow />);
    await act(async () => {});
    expect(fake.order).toEqual(['listens pet-look', 'said']);
    expect(fake.said).toEqual([['main', 'pet-did', 'ready']]);
    expect(fake.props.at(-1)).toMatchObject({ look: FIRST_LOOK, area: { width: 800, perches: false } });
    act(() => fake.hear!({ payload: { scale: 0.9, feed: 'treat' } }));
    expect(fake.props.at(-1)!.look).toEqual({ scale: 0.9, feed: 'treat', wearing: [] });
    view.unmount();
    await act(async () => {});
    expect(fake.stopped).toBe(1);
  });
});
