import { useSyncExternalStore } from 'react';
import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { createStore } from '@/data/store';
import { USE_MOCK } from '@/data/env';
import { currentLanguage } from '@/i18n';

/**
 * "A newer Tarry is in the store": where the latest version comes from, when the app asks, and what it remembers.
 *
 *  - iPhone: Apple's public lookup for the app's bundle id. It answers with what the App Store actually offers,
 *    so nothing has to be published by hand at release.
 *  - Android: Google has no such lookup, so the app reads `app-versions.json` from the homepage. That file is
 *    bumped by hand once a release is live in the Play Store (see docs/HANDOVER.md).
 *
 * A check that fails (offline, the app not in the store yet, a broken answer) is silent: the user is only ever
 * told about a version that is really there.
 */

export const IOS_BUNDLE_ID = 'app.tarry.mobile';
export const ANDROID_PACKAGE = 'app.tarry.mobile';
export const VERSION_MANIFEST_URL = 'https://tarry.here/app-versions.json';
/** The app asks at launch, and again when it comes back to the front after this long. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const SKIPPED_KEY = 'tarry.update.skipped';
const NOTES_MAX = 600;

export interface AvailableUpdate {
  version: string;
  /** What changed, as the store (or the manifest) words it. */
  notes: string | null;
  /** Opens the store page in the store app. */
  storeUrl: string;
  /** Used when `storeUrl` cannot be opened (no store app on the device). */
  webUrl: string;
}

export interface UpdateState {
  current: string;
  /** A newer version than `current`, or null (none, or not known yet). */
  available: AvailableUpdate | null;
  /** The version the user answered "later" to: it is not offered again, Settings still shows it. */
  skipped: string | null;
  /** 'ok' once a check has answered, 'failed' when the last one could not. */
  status: 'idle' | 'ok' | 'failed';
}

export type UpdatePlatform = 'ios' | 'android';

const VERSION_RE = /^\d+(\.\d+){0,3}$/;

export function isVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION_RE.test(value);
}

/** > 0 when `a` is newer than `b`. Missing parts count as 0, so 1.2 equals 1.2.0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function cleanNotes(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  return text.length > NOTES_MAX ? `${text.slice(0, NOTES_MAX).trimEnd()}…` : text;
}

/** The first app in an App Store lookup answer, or null when the store has no such app. */
export function parseAppStoreLookup(body: unknown): AvailableUpdate | null {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results) || results.length === 0) return null;
  const app = results[0] as { version?: unknown; trackId?: unknown; trackViewUrl?: unknown; releaseNotes?: unknown };
  if (!isVersion(app.version)) return null;
  const id = typeof app.trackId === 'number' && Number.isFinite(app.trackId) ? String(app.trackId) : null;
  const page = typeof app.trackViewUrl === 'string' && app.trackViewUrl.startsWith('https://') ? app.trackViewUrl : null;
  const webUrl = page ?? (id ? `https://apps.apple.com/app/id${id}` : null);
  if (!webUrl) return null;
  return { version: app.version, notes: cleanNotes(app.releaseNotes), storeUrl: id ? `itms-apps://apps.apple.com/app/id${id}` : webUrl, webUrl };
}

/** The Android entry of the homepage's version file. `notes` is one text or one per language. */
export function parseVersionManifest(body: unknown, language: string): AvailableUpdate | null {
  const entry = (body as { android?: { version?: unknown; notes?: unknown } } | null)?.android;
  if (!entry || !isVersion(entry.version)) return null;
  const notes = entry.notes && typeof entry.notes === 'object' ? ((entry.notes as Record<string, unknown>)[language] ?? (entry.notes as Record<string, unknown>).ko) : entry.notes;
  return {
    version: entry.version,
    notes: cleanNotes(notes),
    storeUrl: `market://details?id=${ANDROID_PACKAGE}`,
    webUrl: `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`,
  };
}

/**
 * The App Store is one store per country and the lookup asks one of them (the US one when none is named), so an
 * app sold only in Korea is not found there. The phone's own region goes first, then Korea, then the default.
 */
export function lookupCountries(localeTag: string | null): (string | null)[] {
  const region = localeTag?.match(/[-_]([A-Za-z]{2})\b/)?.[1]?.toLowerCase() ?? null;
  const countries: (string | null)[] = region && region !== 'kr' ? [region, 'kr'] : ['kr'];
  return [...countries, null];
}

export interface UpdateDeps {
  platform: UpdatePlatform;
  current: string;
  language: () => string;
  localeTag: () => string | null;
  fetchJson: (url: string) => Promise<unknown>;
  now: () => number;
  readSkipped: () => Promise<string | null>;
  writeSkipped: (version: string) => Promise<void>;
}

async function latestInStore(deps: UpdateDeps): Promise<AvailableUpdate | null> {
  if (deps.platform === 'android') return parseVersionManifest(await deps.fetchJson(VERSION_MANIFEST_URL), deps.language());
  for (const country of lookupCountries(deps.localeTag())) {
    const found = parseAppStoreLookup(await deps.fetchJson(`https://itunes.apple.com/lookup?bundleId=${IOS_BUNDLE_ID}${country ? `&country=${country}` : ''}`));
    if (found) return found;
  }
  return null;
}

export function createUpdateChecker(deps: UpdateDeps) {
  const state = createStore<UpdateState>({ current: deps.current, available: null, skipped: null, status: 'idle' });
  let checkedAt: number | null = null;
  let running: Promise<UpdateState> | null = null;
  let skippedLoaded = false;

  const run = async (): Promise<UpdateState> => {
    if (!skippedLoaded) {
      const skipped = await deps.readSkipped().catch(() => null);
      skippedLoaded = true;
      // a "later" answered while this read was under way is newer than what was stored
      if (skipped && !state.getSnapshot().skipped) state.update((s) => ({ ...s, skipped }));
    }
    try {
      const latest = await latestInStore(deps);
      checkedAt = deps.now();
      const available = latest && compareVersions(latest.version, deps.current) > 0 ? latest : null;
      state.update((s) => ({ ...s, available, status: 'ok' }));
    } catch {
      // keeps what an earlier check found: a lost connection does not take a known update away
      state.update((s) => ({ ...s, status: 'failed' }));
    }
    return state.getSnapshot();
  };

  return {
    state,
    /** Asks the store, at most once per `CHECK_EVERY_MS` unless `force`. Never rejects. */
    check(force = false): Promise<UpdateState> {
      if (running) return running;
      if (!force && checkedAt !== null && deps.now() - checkedAt < CHECK_EVERY_MS) return Promise.resolve(state.getSnapshot());
      running = run().finally(() => {
        running = null;
      });
      return running;
    },
    /** "Later": this version is not offered again on this phone. */
    skip(version: string): void {
      state.update((s) => ({ ...s, skipped: version }));
      void deps.writeSkipped(version).catch(() => undefined);
    },
  };
}

export type UpdateChecker = ReturnType<typeof createUpdateChecker>;

/** The update the user should be asked about now: newer than this app and not answered "later". */
export function updateToOffer(state: UpdateState): AvailableUpdate | null {
  return state.available && state.available.version !== state.skipped ? state.available : null;
}

async function fetchJson(url: string): Promise<unknown> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: abort.signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function deviceLocaleTag(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || null;
  } catch {
    return null;
  }
}

/** The app's own checker. The sample-data build never asks the network: it has nothing to update to. */
export const appUpdate: UpdateChecker = createUpdateChecker({
  platform: Platform.OS === 'android' ? 'android' : 'ios',
  current: Constants.expoConfig?.version ?? '0.0.0',
  language: currentLanguage,
  localeTag: deviceLocaleTag,
  fetchJson: USE_MOCK ? async () => null : fetchJson,
  now: () => Date.now(),
  readSkipped: () => SecureStore.getItemAsync(SKIPPED_KEY),
  writeSkipped: (version) => SecureStore.setItemAsync(SKIPPED_KEY, version),
});

export function useUpdateState(checker: UpdateChecker = appUpdate): UpdateState {
  return useSyncExternalStore(checker.state.subscribe, checker.state.getSnapshot, checker.state.getSnapshot);
}

/** Opens the store page: the store app first, the web page when there is none. False when neither opened. */
export async function openStore(update: AvailableUpdate): Promise<boolean> {
  try {
    await Linking.openURL(update.storeUrl);
    return true;
  } catch {
    try {
      await Linking.openURL(update.webUrl);
      return true;
    } catch {
      return false;
    }
  }
}
