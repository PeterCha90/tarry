/** The support (tip jar) port on top of the native store helper. Pure apart from the helper it is given. */
import { t } from '@/i18n';
import type { SupportPort, SupportState, SupportTierId } from './ports';
import { createStore } from './store';
import { SUPPORT_PRODUCT_IDS, SUPPORT_TIERS, supportTier } from './supportTiers';
import type { IapResult } from '@/native/iap';
import type { PurchaseOutcome } from '@/native/iapMapping';

export interface IapHelper {
  connect(): Promise<IapResult<void>>;
  loadProducts(skus: readonly string[]): Promise<IapResult<Record<string, string>>>;
  buy(sku: string): Promise<IapResult<PurchaseOutcome>>;
  disconnect(): Promise<void>;
}

const idle = (): SupportState => ({ status: 'idle', tiers: SUPPORT_TIERS.map((x) => ({ id: x.id, price: null })) });

export function createSupportPort(iap: IapHelper): SupportPort {
  const state = createStore<SupportState>(idle());
  let loading: Promise<void> | null = null;

  const doLoad = async () => {
    state.set({ ...state.getSnapshot(), status: 'loading' });
    const conn = await iap.connect();
    const products = conn.ok ? await iap.loadProducts(SUPPORT_PRODUCT_IDS) : null;
    // a store that knows none of the products cannot sell anything either
    if (!products?.ok || Object.keys(products.value).length === 0) {
      state.set({ status: 'unavailable', tiers: idle().tiers });
      return;
    }
    state.set({ status: 'ready', tiers: SUPPORT_TIERS.map((x) => ({ id: x.id, price: products.value[x.productId] ?? null })) });
  };

  return {
    state,
    load() {
      if (state.getSnapshot().status === 'ready') return Promise.resolve();
      loading ??= doLoad().finally(() => {
        loading = null;
      });
      return loading;
    },
    async buy(id: SupportTierId) {
      if (state.getSnapshot().status !== 'ready') return { ok: false, error: t('support.storeUnavailable') };
      const res = await iap.buy(supportTier(id).productId);
      if (res.ok) return { ok: true, value: { outcome: res.value } };
      return { ok: false, error: t(res.reason === 'unavailable' ? 'support.storeUnavailable' : 'support.purchaseFailed') };
    },
    async release() {
      await iap.disconnect();
      state.set(idle());
    },
  };
}
