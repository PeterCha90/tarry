/** How often the dog is drawn: a screen's every frame for a dog in motion, 30 a second for one that takes it easy. */
import type { ActionName } from '@tarry/pet/dog3d';

/** Between two pictures of a calm dog, in ms. The slack is for a frame that comes early. */
const SLOW_MS = 1000 / 30 - 4;

const CALM: ReadonlySet<ActionName> = new Set<ActionName>(['idle', 'walk', 'sit', 'lie']);

/** Resting or walking, with no toss or play mode under way (`busy`). */
export const isCalm = (action: ActionName, busy: boolean): boolean => !busy && CALM.has(action);

/** Whether a frame `since` ms after the last picture is left out. By time, so the display's rate does not matter. */
export const skipsFrame = (calm: boolean, since: number): boolean => calm && since < SLOW_MS;
