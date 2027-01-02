/**
 * The floor in Tarry's own window. The dog on the desktop walks along the bottom of the screen's work area, on top of
 * every window. Where Tarry's window reaches down there, that much of it is left free: `--pet-floor` on the document,
 * which the shell and everything fixed to the window's lower edge add to their own.
 */
import { useEffect, useState } from 'react';
import { petView } from '@tarry/shared';
import { useStore } from '../data/hooks';
import { useNative, useTarryClient } from '../data/provider';
import type { PetPort, Store } from '../data/ports';
import { petOut } from './petOut';
import { watchArea } from './watchArea';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The height of the grown dog on the screen, in px. A puppy's is as much smaller as the puppy. */
export const DOG_HEIGHT = 160;
/** The most of the window's height that is left free, whatever hangs below the screen. */
const MOST_OF_WINDOW = 0.4;
/** At most one look at the window in this long, in ms. */
const EVERY_MS = 100;

/** How much of the window's lower edge lies where the dog walks. 0 when they share no column of the screen. */
export function floorOverlap(window: Box, area: Box, dogHeight: number): number {
  const floor = area.y + area.height;
  const shared = window.x < area.x + area.width && window.x + window.width > area.x;
  // a window wholly under the floor is on a monitor below
  if (!shared || window.y >= floor) return 0;
  // a window that hangs under the floor has the whole dog above its own lower edge, and that far up stays free
  return Math.min(window.height * MOST_OF_WINDOW, Math.max(0, window.y + window.height - (floor - dogHeight)));
}

/** The floor as it is set now, in px of the page. */
export const currentPetFloor = (): number => parseFloat(document.documentElement.style.getPropertyValue('--pet-floor')) || 0;

const NO_DOG: Store<ReturnType<PetPort['getSnapshot']> | null> = { getSnapshot: () => null, subscribe: () => () => {} };

/** Keeps `--pet-floor`, and returns it. 0 while the dog's window is not out, in full screen, and in the browser. */
export function usePetFloor(): number {
  const native = useNative();
  const client = useTarryClient();
  const on = useStore(petOut(native)) && native.kind === 'tauri';
  // the record is only read while the dog is out: reading it makes one
  const record = useStore(on ? client.pet : NO_DOG)?.record;
  // until the record is known the dog counts as grown: too much room is better than a covered button
  const dogHeight = DOG_HEIGHT * (record ? petView(record, new Date()).scale : 1);
  const [floor, setFloor] = useState(0);

  useEffect(() => {
    if (!on) return;
    let gone = false;
    let area: Box | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = -EVERY_MS;
    const stops: (() => void)[] = [];

    const measure = async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const main = getCurrentWindow();
      const [position, size, factor, full] = await Promise.all([main.innerPosition(), main.innerSize(), main.scaleFactor(), main.isFullscreen()]);
      if (gone || !area) return;
      const box = { x: position.x / factor, y: position.y / factor, width: size.width / factor, height: size.height / factor };
      const overlap = full ? 0 : floorOverlap(box, area, dogHeight);
      // a zoomed page has fewer px of its own than the window has on the screen
      setFloor(Math.ceil((overlap * (window.innerWidth || box.width)) / box.width));
    };
    /** Now, or as soon as 100 ms have passed since the last look. */
    const look = () => {
      if (timer !== undefined) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          last = performance.now();
          void measure().catch((e: unknown) => console.error('Tarry cannot tell where its window is', e));
        },
        Math.max(0, last + EVERY_MS - performance.now()),
      );
    };

    const stopArea = watchArea(
      () => native.petArea().then((found) => found ?? Promise.reject(new Error('no work area'))),
      (next) => {
        area = next;
        look();
      },
    );
    window.addEventListener('resize', look);
    void import('@tauri-apps/api/window')
      .then(async ({ getCurrentWindow }) => {
        const main = getCurrentWindow();
        for (const stop of await Promise.all([main.onMoved(look), main.onResized(look)])) {
          if (gone) stop();
          else stops.push(stop);
        }
        look();
      })
      .catch((e: unknown) => console.error('Tarry cannot follow its window', e));

    return () => {
      gone = true;
      clearTimeout(timer);
      stopArea();
      window.removeEventListener('resize', look);
      stops.forEach((stop) => stop());
    };
  }, [on, native, dogHeight]);

  const shown = on ? floor : 0;
  useEffect(() => {
    if (!shown) return;
    const { style } = document.documentElement;
    style.setProperty('--pet-floor', `${shown}px`);
    return () => void style.removeProperty('--pet-floor');
  }, [shown]);
  return shown;
}
