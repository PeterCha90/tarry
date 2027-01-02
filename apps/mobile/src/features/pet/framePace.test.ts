import { isCalm, skipsFrame } from './framePace';

test('only a dog that rests or walks with nothing under way is drawn less often', () => {
  for (const action of ['idle', 'walk', 'sit', 'lie'] as const) expect(isCalm(action, false)).toBe(true);
  // a jump, a spin, a throw being fetched
  for (const action of ['spin', 'happy', 'run', 'catch', 'pickup', 'drop', 'carry', 'chew', 'held'] as const) expect(isCalm(action, false)).toBe(false);
  // a toss or play mode, whatever the dog itself is doing
  expect(isCalm('idle', true)).toBe(false);
});

/** One second of a display's frames: how many are drawn. */
function drawn(hz: number, calm: boolean) {
  let last = NaN;
  let count = 0;
  for (let i = 0; i < hz; i++) {
    const now = (i * 1000) / hz;
    if (skipsFrame(calm, now - last)) continue;
    last = now;
    count++;
  }
  return count;
}

test('a calm dog is drawn 30 times a second at 60 Hz and at 120 Hz, a lively one every frame', () => {
  expect([drawn(60, true), drawn(120, true)]).toEqual([30, 30]);
  expect([drawn(60, false), drawn(120, false)]).toEqual([60, 120]);
});

test('time decides, not the count of frames: a display that slows down loses nothing', () => {
  expect(drawn(30, true)).toBe(30);
});
