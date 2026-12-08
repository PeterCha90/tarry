/** Pure helpers that turn expo-iap's answers into the three outcomes the app knows. No native imports. */

export type PurchaseOutcome = 'purchased' | 'cancelled' | 'pending';

/**
 * A store error code (expo-iap `ErrorCode`) read as an outcome: the person closed the sheet (`cancelled`) or the
 * purchase waits for someone's approval (`pending`: Ask to Buy on iOS, "deferred-payment"). `null` = a real failure.
 */
export function outcomeFromErrorCode(code: unknown): PurchaseOutcome | null {
  if (code === 'user-cancelled') return 'cancelled';
  if (code === 'deferred-payment' || code === 'pending') return 'pending';
  return null;
}

/** A purchase the store reports as `pending` (Android pending payment) is not paid yet, so it must not be finished. */
export function outcomeFromPurchaseState(state: unknown): 'purchased' | 'pending' {
  return state === 'pending' ? 'pending' : 'purchased';
}

/** `displayPrice` per product id, skipping products the store did not know or priced without text. */
export function pricesBySku(products: readonly { id?: unknown; displayPrice?: unknown }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of products) if (typeof p.id === 'string' && typeof p.displayPrice === 'string' && p.displayPrice) out[p.id] = p.displayPrice;
  return out;
}
