/** Pure helpers that turn RevenueCat's answers into the three outcomes the app knows. No native imports. */

export type PurchaseOutcome = 'purchased' | 'cancelled' | 'pending';

// PURCHASES_ERROR_CODE values, copied so this file stays free of the native library
const PURCHASE_CANCELLED_ERROR = '1';
const PAYMENT_PENDING_ERROR = '20';

/**
 * A RevenueCat `PurchasesError` read as an outcome: the person closed the sheet (`cancelled`) or the purchase waits
 * for someone's approval (`pending`: Ask to Buy on iOS, pending payment on Android). `null` = a real failure.
 */
export function outcomeFromError(error: unknown): PurchaseOutcome | null {
  const e = error as { code?: unknown; userCancelled?: unknown } | null | undefined;
  if (e?.userCancelled === true || String(e?.code) === PURCHASE_CANCELLED_ERROR) return 'cancelled';
  if (String(e?.code) === PAYMENT_PENDING_ERROR) return 'pending';
  return null;
}

/** `priceString` per product identifier, skipping products the store priced without text. */
export function pricesByIdentifier(products: readonly { identifier?: unknown; priceString?: unknown }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of products) if (typeof p.identifier === 'string' && typeof p.priceString === 'string' && p.priceString) out[p.identifier] = p.priceString;
  return out;
}
