import { describe, expect, it } from 'vitest';
import { DRAG_AFTER } from './carry';
import { HOLD_SECONDS, stepPress, type Press, type PressEvent } from './press';

const run = (events: PressEvent[]) => {
  let press: Press = null;
  return events.map((event) => {
    const next = stepPress(press, event);
    press = next.press;
    return next.effect;
  });
};
const at = { x: 100, y: 100 };
const down: PressEvent = { type: 'down', button: 0, at, seconds: 10 };

describe('a press on the dog', () => {
  it('is a click when let go before the hold is up', () => {
    expect(run([down, { type: 'tick', seconds: 10 + HOLD_SECONDS - 0.01 }, { type: 'up' }])).toEqual([null, null, 'click']);
  });

  it('opens the menu after a second without moving, and the release that follows is nothing', () => {
    expect(run([down, { type: 'tick', seconds: 10 + HOLD_SECONDS }, { type: 'up' }])).toEqual([null, 'menu', null]);
  });

  it('a wobble of a few pixels does not stop the hold', () => {
    const near = { x: at.x + DRAG_AFTER, y: at.y };
    expect(run([down, { type: 'move', at: near }, { type: 'tick', seconds: 11 }])).toEqual([null, null, 'menu']);
  });

  it('is a drag once it has gone further, and no menu comes after', () => {
    const far = { x: at.x + DRAG_AFTER + 1, y: at.y };
    expect(run([down, { type: 'move', at: far }, { type: 'tick', seconds: 12 }, { type: 'up' }])).toEqual([null, 'drag', null, null]);
  });

  it('a right click opens the menu at once', () => {
    expect(run([{ type: 'context' }])).toEqual(['menu']);
    // The right button going down starts no press of its own.
    expect(run([{ type: 'down', button: 2, at, seconds: 0 }, { type: 'tick', seconds: 5 }, { type: 'up' }])).toEqual([null, null, null]);
  });

  it('a lost press is nothing', () => {
    expect(run([down, { type: 'cancel' }, { type: 'tick', seconds: 12 }])).toEqual([null, null, null]);
  });
});
