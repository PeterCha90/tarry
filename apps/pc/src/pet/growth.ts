/** `?cycle=1` shows the growth stages one after the other, since the window never gets the keyboard. */
const STAGES = [0, 0.25, 0.5, 0.75, 1];
const STAGE_SECONDS = 6;

/** Growth (0 newborn, 1 grown) after this many seconds of the cycle. */
export const growthStage = (seconds: number) => STAGES[Math.floor(seconds / STAGE_SECONDS) % STAGES.length]!;
/** Size of a pet of this growth, as a share of a grown one. */
export const growthScale = (growth: number) => 0.6 + 0.4 * growth;
