import type { PetArea } from './workArea';

const EVERY_MS = 30_000;
/** No event tells of another screen or another scale, so it is looked at this often. */
const SCREEN_MS = 1_000;
/** Until there has been an answer, a question that failed is asked again this much later. */
const RETRY_MS = [1_000, 2_000, 5_000];

export const screenSignature = () =>
  `${window.screen.width}x${window.screen.height}+${window.screen.availWidth}x${window.screen.availHeight}@${window.devicePixelRatio}`;

/**
 * Asks for the work area now, every so often, and when the screen changes, and tells of it only when it differs from
 * the last time. Before the first answer it asks again sooner. Returns how to stop.
 */
export function watchArea(ask: () => Promise<PetArea>, onArea: (area: PetArea) => void, everyMs: number = EVERY_MS): () => void {
  let told: string | null = null;
  let stopped = false;
  let failed = false;
  let retries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const read = (): void =>
    void ask().then(
      (area) => {
        const key = JSON.stringify([area.x, area.y, area.width, area.height, area.perches]);
        if (stopped || key === told) return;
        told = key;
        onArea(area);
      },
      (e: unknown) => {
        if (!failed) console.error('the pet cannot read the work area', e);
        failed = true;
        if (stopped || told !== null || retries === RETRY_MS.length) return;
        clearTimeout(retry);
        retry = setTimeout(read, RETRY_MS[retries++]);
      },
    );
  read();
  const timer = setInterval(read, everyMs);
  let screen = screenSignature();
  const looking = setInterval(() => {
    const now = screenSignature();
    if (now === screen) return;
    screen = now;
    read();
  }, SCREEN_MS);
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(timer);
    clearInterval(looking);
  };
}
