/**
 * Build-time configuration. Expo inlines `process.env.EXPO_PUBLIC_*` only for literal property accesses, so each
 * variable is read explicitly.
 */
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
export const RELAY_URL = process.env.EXPO_PUBLIC_RELAY_URL ?? '';
/** RevenueCat public SDK keys (tip jar). Empty = the tip jar answers `unavailable`. */
export const REVENUECAT_IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '';
export const REVENUECAT_ANDROID_KEY = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ?? '';

/**
 * In-memory mock adapter instead of `@tarry/client` (tests, design work). Dev builds only: the mock accepts a
 * fixed sign-in / pairing code, so a release build must never fall back to it.
 */
export const USE_MOCK = __DEV__ && process.env.EXPO_PUBLIC_TARRY_MOCK === '1';

/** Dev helpers are compiled out of release builds: they only apply when `__DEV__` is true. */
export const DEV_MOCK_SIGNED_IN = __DEV__ && process.env.EXPO_PUBLIC_MOCK_SIGNED_IN === '1';
export const DEV_MOCK_GOOGLE = __DEV__ && process.env.EXPO_PUBLIC_MOCK_GOOGLE === '1';
export const DEV_ROUTE: string | null = __DEV__ ? (process.env.EXPO_PUBLIC_DEV_ROUTE ?? null) : null;
