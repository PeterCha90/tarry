import type { Language } from '@/i18n';
import type { SupportTierId } from './ports';

export interface SupportTier {
  id: SupportTierId;
  emoji: string;
  /** Consumable in-app product id, created in App Store Connect and Google Play Console. */
  productId: string;
  /** `support.*` i18n key of the label. */
  labelKey: 'support.coffee' | 'support.meal' | 'support.chicken';
  /** Shown until the store answers (or when it never does). */
  fallback: Record<Language, string>;
}

export const SUPPORT_TIERS: readonly SupportTier[] = [
  { id: 'coffee', emoji: '☕', productId: 'tarry.tip.coffee', labelKey: 'support.coffee', fallback: { ko: '₩3,300', en: '$1.99' } },
  { id: 'meal', emoji: '🍚', productId: 'tarry.tip.meal', labelKey: 'support.meal', fallback: { ko: '₩9,900', en: '$5.99' } },
  { id: 'chicken', emoji: '🍗', productId: 'tarry.tip.chicken', labelKey: 'support.chicken', fallback: { ko: '₩22,000', en: '$12.99' } },
];

export const SUPPORT_PRODUCT_IDS: readonly string[] = SUPPORT_TIERS.map((x) => x.productId);

export function supportTier(id: SupportTierId): SupportTier {
  return SUPPORT_TIERS.find((x) => x.id === id) ?? SUPPORT_TIERS[0]!;
}
