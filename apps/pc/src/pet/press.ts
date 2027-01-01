/** What a press on the dog turns out to be: a click (it is petted), a drag (it is lifted) or a hold (the menu). No DOM here. */
import { isDrag, type Point } from './carry';

/** The button has to stay down this long, without the pointer going anywhere, for the menu. */
export const HOLD_SECONDS = 1;

/** A press that could still become any of the three, or null. */
export type Press = { from: Point; since: number } | null;

export type PressEvent =
  | { type: 'down'; button: number; at: Point; seconds: number }
  | { type: 'move'; at: Point }
  | { type: 'tick'; seconds: number }
  | { type: 'up' }
  | { type: 'cancel' }
  /** The right button, or ctrl and a click. */
  | { type: 'context' };

export type PressEffect = 'click' | 'drag' | 'menu' | null;

export function stepPress(press: Press, event: PressEvent): { press: Press; effect: PressEffect } {
  switch (event.type) {
    case 'down':
      return { press: event.button === 0 ? { from: event.at, since: event.seconds } : null, effect: null };
    case 'move':
      // Moving before the second is up is a drag, and the hold is off.
      return press && isDrag(press.from, event.at) ? { press: null, effect: 'drag' } : { press, effect: null };
    case 'tick':
      return press && event.seconds - press.since >= HOLD_SECONDS ? { press: null, effect: 'menu' } : { press, effect: null };
    case 'up':
      return { press: null, effect: press ? 'click' : null };
    case 'cancel':
      return { press: null, effect: null };
    case 'context':
      return { press: null, effect: 'menu' };
  }
}
