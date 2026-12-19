/**
 * The launcher icon follows the agent profile's dog preset (iOS/Android cannot show arbitrary
 * images, so an uploaded photo falls back to the default icon). Signing out leaves the icon alone: iOS shows
 * a "you have changed the icon" alert on every change, and a session that blinks to signed-out at launch
 * (offline token refresh) used to reset the icon and set it back, two alerts for nothing.
 *
 * `expo-alternate-app-icons` is a native module: it is absent in Expo Go / older dev builds, so it is
 * loaded lazily and every failure is swallowed.
 */

export type DesiredAppIcon =
  | { kind: 'set'; name: string }
  | { kind: 'reset' }
  /** Profile not loaded yet: leave the icon as is. */
  | { kind: 'keep' };

export interface AlternateIconsApi {
  supportsAlternateIcons: boolean;
  getAppIconName(): string | null;
  setAlternateAppIcon(name: string | null): Promise<string | null>;
}

const PRESET_RE = /^dog-(0[1-9]|1[01])$/;

/** `dog-03` -> `Dog03` (PascalCase, as registered by the config plugin in app.json). */
export function iconNameForPreset(presetId: string | null | undefined): string | null {
  if (!presetId || !PRESET_RE.test(presetId)) return null;
  return `Dog${presetId.slice(4)}`;
}

export function decideAppIcon(
  status: 'loading' | 'signedIn' | 'signedOut',
  agent: { preset_id?: string | null; image_url?: string | null } | null | undefined,
): DesiredAppIcon {
  if (status !== 'signedIn' || !agent) return { kind: 'keep' };
  if (agent.image_url) return { kind: 'reset' }; // uploaded photo: no matching launcher icon
  const name = iconNameForPreset(agent.preset_id);
  return name ? { kind: 'set', name } : { kind: 'reset' };
}

type ApplyResult = 'changed' | 'unchanged' | 'failed';

async function tryApply(desired: DesiredAppIcon, api: AlternateIconsApi | null): Promise<ApplyResult> {
  if (desired.kind === 'keep' || !api || !api.supportsAlternateIcons) return 'unchanged';
  try {
    const current = api.getAppIconName();
    const target = desired.kind === 'set' ? desired.name : null;
    if ((current ?? null) === target) return 'unchanged';
    await api.setAlternateAppIcon(target);
    return 'changed';
  } catch (e) {
    if (__DEV__) console.log('[app-icon] not changed:', e instanceof Error ? e.message : e);
    return 'failed';
  }
}

/**
 * Apply a decision. iOS shows a system alert on every change, so nothing happens when the active
 * icon already matches. Resolves to whether the native call was made.
 */
export async function applyAppIcon(desired: DesiredAppIcon, api: AlternateIconsApi | null = loadApi()): Promise<boolean> {
  return (await tryApply(desired, api)) === 'changed';
}

/** How long to wait before the one retry: long enough for the iOS "icon changed" alert to be dismissed. */
export const APP_ICON_RETRY_MS = 2000;

let queue: Promise<unknown> = Promise.resolve();
let latestRequest = 0;

/**
 * Apply decisions one at a time, newest wins. iOS rejects a change made while the previous one is
 * still showing its alert, and the failure used to leave the wrong icon until the next launch.
 * So a request waits for the one before it, is dropped when a newer one arrived meanwhile, and is
 * tried once more after a failure.
 */
export function requestAppIcon(
  desired: DesiredAppIcon,
  api: AlternateIconsApi | null = loadApi(),
  retryMs: number = APP_ICON_RETRY_MS,
): Promise<boolean> {
  // "keep" must not cancel a change that is still waiting its turn
  if (desired.kind === 'keep') return Promise.resolve(false);
  const mine = ++latestRequest;
  const run = async (): Promise<boolean> => {
    if (mine !== latestRequest) return false;
    let result = await tryApply(desired, api);
    if (result === 'failed') {
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      if (mine !== latestRequest) return false;
      result = await tryApply(desired, api);
    }
    return result === 'changed';
  };
  const next = queue.then(run, run);
  queue = next;
  return next;
}

let cached: AlternateIconsApi | null | undefined;
function loadApi(): AlternateIconsApi | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const m = require('expo-alternate-app-icons') as AlternateIconsApi;
    cached = m;
  } catch {
    cached = null; // Expo Go / no native module
  }
  return cached;
}

/** The preset behind the launcher icon this phone shows right now (`Dog03` -> `dog-03`), or null for the default icon. */
export function presetForIconName(name: string | null | undefined): string | null {
  const m = name ? /^Dog(0[1-9]|1[01])$/.exec(name) : null;
  return m ? `dog-${m[1]}` : null;
}

/** Synchronous, so the launch splash can draw the same dog as the icon the user just tapped. */
export function currentIconPreset(api: AlternateIconsApi | null = loadApi()): string | null {
  try {
    return api?.supportsAlternateIcons ? presetForIconName(api.getAppIconName()) : null;
  } catch {
    return null;
  }
}
