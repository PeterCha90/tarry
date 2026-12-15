/**
 * The only file that imports `react-native-purchases` (RevenueCat over StoreKit / Play Billing). The library is
 * loaded on first use, so a development build made before the native module existed still starts: every call then
 * answers `unavailable`, as it does when no API key is configured for the platform.
 * Tips are consumables that unlock nothing, so no offerings or entitlements are used: products are fetched by id.
 * RevenueCat finishes (consumes) each paid transaction itself, so a tip can be bought again.
 */
import { Platform } from 'react-native';
import { REVENUECAT_ANDROID_KEY, REVENUECAT_IOS_KEY } from '../data/env';
import { outcomeFromError, pricesByIdentifier, type PurchaseOutcome } from './iapMapping';

export type IapResult<T> = { ok: true; value: T } | { ok: false; reason: 'unavailable' | 'failed' };

type Lib = typeof import('react-native-purchases');
type Purchases = Lib['default'];
type Product = Awaited<ReturnType<Purchases['getProducts']>>[number];

const ok = <T,>(value: T): IapResult<T> => ({ ok: true, value });
const unavailable = { ok: false, reason: 'unavailable' } as const;
const failed = { ok: false, reason: 'failed' } as const;

let lib: { lib: Lib | null } | undefined;
/** `null` when the native module is not in this build (loading the library throws then). Loaded once, on first use. */
function load(): Lib | null {
  if (!lib) {
    try {
      // a lazy require, not a top-level import: the module's native half is looked up while it loads
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      lib = { lib: require('react-native-purchases') as Lib };
    } catch {
      lib = { lib: null };
    }
  }
  return lib.lib;
}

let configured = false;
/** Products seen by `loadProducts`, kept so `buy` can hand the same objects back to the SDK. */
const known = new Map<string, Product>();

/** Configures the SDK once per process. */
export async function connect(): Promise<IapResult<void>> {
  const mod = load();
  const apiKey = Platform.OS === 'ios' ? REVENUECAT_IOS_KEY : Platform.OS === 'android' ? REVENUECAT_ANDROID_KEY : '';
  if (!mod || !apiKey) return unavailable;
  try {
    if (!configured) {
      mod.default.configure({ apiKey });
      configured = true;
    }
    return ok(undefined);
  } catch {
    return unavailable;
  }
}

/** Localized `priceString` per product id (ids the store does not know are left out). */
export async function loadProducts(skus: readonly string[]): Promise<IapResult<Record<string, string>>> {
  const mod = load();
  if (!mod || !configured) return unavailable;
  try {
    const products = await mod.default.getProducts([...skus], mod.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
    for (const p of products) known.set(p.identifier, p);
    return ok(pricesByIdentifier(products));
  } catch {
    return unavailable;
  }
}

/** Buys one consumable. */
export async function buy(sku: string): Promise<IapResult<PurchaseOutcome>> {
  const mod = load();
  if (!mod || !configured) return unavailable;
  try {
    const product = known.get(sku) ?? (await mod.default.getProducts([sku], mod.PRODUCT_CATEGORY.NON_SUBSCRIPTION))[0];
    if (!product) return failed;
    await mod.default.purchaseStoreProduct(product);
    return ok('purchased');
  } catch (e) {
    const outcome = outcomeFromError(e);
    return outcome ? ok(outcome) : failed;
  }
}

/** RevenueCat keeps its own connection; there is nothing to close. */
export async function disconnect(): Promise<void> {}
