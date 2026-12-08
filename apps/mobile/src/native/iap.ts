/**
 * The only file that imports `expo-iap` (StoreKit 2 + Play Billing). The library is loaded on first use, so a
 * development build made before the native module existed still starts: every call then answers `unavailable`.
 * Purchases are event driven in expo-iap: `requestPurchase` only opens the sheet, the outcome comes from listeners.
 */
import { outcomeFromErrorCode, outcomeFromPurchaseState, pricesBySku, type PurchaseOutcome } from './iapMapping';

export type IapResult<T> = { ok: true; value: T } | { ok: false; reason: 'unavailable' | 'failed' };

type Iap = typeof import('expo-iap');

const ok = <T,>(value: T): IapResult<T> => ({ ok: true, value });
const unavailable = { ok: false, reason: 'unavailable' } as const;
const failed = { ok: false, reason: 'failed' } as const;

let lib: { iap: Iap | null } | undefined;
/** `null` when the native module is not in this build (loading the library throws then). Loaded once, on first use. */
async function load(): Promise<Iap | null> {
  if (!lib) {
    try {
      // a lazy require, not a top-level import: the module's native half is looked up while it loads
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      lib = { iap: require('expo-iap') as Iap };
    } catch {
      lib = { iap: null };
    }
  }
  return lib.iap;
}

/** Opens the store connection. */
export async function connect(): Promise<IapResult<void>> {
  const iap = await load();
  if (!iap) return unavailable;
  try {
    return (await iap.initConnection()) ? ok(undefined) : unavailable;
  } catch {
    return unavailable;
  }
}

/** Localized `displayPrice` per product id (ids the store does not know are left out). */
export async function loadProducts(skus: readonly string[]): Promise<IapResult<Record<string, string>>> {
  const iap = await load();
  if (!iap) return unavailable;
  try {
    const products = await iap.fetchProducts({ skus: [...skus], type: 'in-app' });
    // a consumable left unfinished by an earlier crash would block buying it again on Android
    await finishLeftovers(iap, skus);
    return ok(pricesBySku(products ?? []));
  } catch {
    return unavailable;
  }
}

async function finishLeftovers(iap: Iap, skus: readonly string[]) {
  try {
    const owned = await iap.getAvailablePurchases();
    for (const purchase of owned) {
      if (skus.includes(purchase.productId) && outcomeFromPurchaseState(purchase.purchaseState) === 'purchased') await iap.finishTransaction({ purchase, isConsumable: true });
    }
  } catch {
    // best effort
  }
}

/** Buys one consumable. A paid purchase is always finished as a consumable so it can be bought again. */
export function buy(sku: string): Promise<IapResult<PurchaseOutcome>> {
  return load().then((iap) => {
    if (!iap) return unavailable;
    return new Promise<IapResult<PurchaseOutcome>>((resolve) => {
      let settled = false;
      const subs: { remove(): void }[] = [];
      const settle = (result: IapResult<PurchaseOutcome>) => {
        if (settled) return;
        settled = true;
        for (const s of subs) s.remove();
        resolve(result);
      };
      const fromError = (e: unknown) => {
        const outcome = outcomeFromErrorCode((e as { code?: unknown } | null)?.code);
        settle(outcome ? ok(outcome) : failed);
      };
      try {
        subs.push(
          iap.purchaseUpdatedListener(async (purchase) => {
            if (purchase.productId !== sku) return;
            const outcome = outcomeFromPurchaseState(purchase.purchaseState);
            if (outcome === 'purchased') {
              try {
                await iap.finishTransaction({ purchase, isConsumable: true });
              } catch {
                return settle(failed);
              }
            }
            settle(ok(outcome));
          }),
          iap.purchaseErrorListener(fromError),
        );
        iap.requestPurchase({ request: { apple: { sku }, google: { skus: [sku] } }, type: 'in-app' }).catch(fromError);
      } catch (e) {
        fromError(e);
      }
    });
  });
}

export async function disconnect(): Promise<void> {
  const iap = await load();
  if (!iap) return;
  try {
    await iap.endConnection();
  } catch {
    // already closed
  }
}
