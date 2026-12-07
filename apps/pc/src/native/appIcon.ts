/**
 * App icon follows the agent profile. Pure decision logic + a small debounced/deduped controller;
 * the React hook lives in `useAppIconSync.ts`.
 */
import type { NativeApi } from './bridge';

export type DesiredIcon =
  | { kind: 'preset'; presetId: string }
  | { kind: 'image'; url: string }
  | { kind: 'reset' }
  /** Not enough information yet (e.g. profile still loading): leave the icon alone. */
  | { kind: 'keep' };

const PRESET_RE = /^dog-(0[1-9]|10)$/;

export function isIconPreset(id: string | null | undefined): id is string {
  return !!id && PRESET_RE.test(id);
}

/** Which icon belongs to this auth + profile state. An uploaded image wins over the preset (like `Avatar`). */
export function decideAppIcon(
  authStatus: 'loading' | 'signedIn' | 'signedOut',
  agent: { preset_id?: string | null; image_url?: string | null } | null | undefined,
): DesiredIcon {
  if (authStatus === 'signedOut') return { kind: 'reset' };
  if (authStatus !== 'signedIn' || !agent) return { kind: 'keep' };
  if (agent.image_url) return { kind: 'image', url: agent.image_url };
  if (isIconPreset(agent.preset_id)) return { kind: 'preset', presetId: agent.preset_id };
  return { kind: 'reset' };
}

function keyOf(d: DesiredIcon): string | null {
  switch (d.kind) {
    case 'keep':
      return null;
    case 'reset':
      return 'reset';
    case 'preset':
      return `preset:${d.presetId}`;
    case 'image':
      return `image:${d.url}`;
  }
}

export interface AppIconSyncOptions {
  debounceMs?: number;
  fetchBytes?: (url: string) => Promise<Uint8Array>;
  onError?: (e: unknown) => void;
}

async function defaultFetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`icon download failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export interface AppIconSync {
  update(desired: DesiredIcon): void;
  dispose(): void;
}

/**
 * Applies the latest desired icon after a quiet period; skips it if it equals what is already
 * applied. A failed apply is not remembered, so the next profile refresh retries it.
 */
export function createAppIconSync(native: Pick<NativeApi, 'setAppIcon' | 'resetAppIcon'>, opts: AppIconSyncOptions = {}): AppIconSync {
  const debounceMs = opts.debounceMs ?? 400;
  const fetchBytes = opts.fetchBytes ?? defaultFetchBytes;
  let applied: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let disposed = false;

  const run = async (desired: DesiredIcon, gen: number) => {
    const key = keyOf(desired);
    if (key === null || key === applied) return;
    try {
      if (desired.kind === 'reset') await native.resetAppIcon();
      else if (desired.kind === 'preset') await native.setAppIcon({ presetId: desired.presetId });
      else if (desired.kind === 'image') {
        const imageBytes = await fetchBytes(desired.url);
        if (disposed || gen !== generation) return; // superseded while downloading
        await native.setAppIcon({ imageBytes });
      }
      if (gen === generation) applied = key;
    } catch (e) {
      opts.onError?.(e);
    }
  };

  return {
    update(desired) {
      generation += 1;
      const gen = generation;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void run(desired, gen), debounceMs);
    },
    dispose() {
      disposed = true;
      generation += 1;
      if (timer) clearTimeout(timer);
    },
  };
}
