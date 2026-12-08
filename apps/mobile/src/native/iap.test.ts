import * as iap from 'expo-iap';
import { buy, connect, disconnect, loadProducts } from './iap';

const m = iap as unknown as Record<string, jest.Mock> as Record<'initConnection' | 'endConnection' | 'fetchProducts' | 'getAvailablePurchases' | 'requestPurchase' | 'finishTransaction' | 'purchaseUpdatedListener' | 'purchaseErrorListener', jest.Mock>;
type Listener = (e: unknown) => void;
let onPurchase: Listener;
let onError: Listener;
const removed = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  m.purchaseUpdatedListener.mockImplementation((l: Listener) => ((onPurchase = l), { remove: removed }));
  m.purchaseErrorListener.mockImplementation((l: Listener) => ((onError = l), { remove: removed }));
  m.requestPurchase.mockResolvedValue(undefined);
  m.finishTransaction.mockResolvedValue(undefined);
  m.getAvailablePurchases.mockResolvedValue([]);
});

describe('native store helper', () => {
  it('connects, and answers unavailable when the store says no or throws', async () => {
    m.initConnection.mockResolvedValueOnce(true);
    expect(await connect()).toEqual({ ok: true, value: undefined });
    m.initConnection.mockResolvedValueOnce(false);
    expect(await connect()).toEqual({ ok: false, reason: 'unavailable' });
    m.initConnection.mockRejectedValueOnce(new Error('x'));
    expect(await connect()).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('loads localized prices per product id', async () => {
    m.fetchProducts.mockResolvedValueOnce([{ id: 'tarry.tip.coffee', displayPrice: '₩2,900' }]);
    expect(await loadProducts(['tarry.tip.coffee', 'tarry.tip.meal'])).toEqual({ ok: true, value: { 'tarry.tip.coffee': '₩2,900' } });
    expect(m.fetchProducts).toHaveBeenCalledWith({ skus: ['tarry.tip.coffee', 'tarry.tip.meal'], type: 'in-app' });
  });

  it('finishes a leftover paid consumable of ours, not other products and not pending ones', async () => {
    const mine = { productId: 'tarry.tip.meal', purchaseState: 'purchased' };
    m.fetchProducts.mockResolvedValueOnce([]);
    m.getAvailablePurchases.mockResolvedValueOnce([mine, { productId: 'other', purchaseState: 'purchased' }, { productId: 'tarry.tip.coffee', purchaseState: 'pending' }]);
    await loadProducts(['tarry.tip.coffee', 'tarry.tip.meal']);
    expect(m.finishTransaction).toHaveBeenCalledTimes(1);
    expect(m.finishTransaction).toHaveBeenCalledWith({ purchase: mine, isConsumable: true });
  });

  it('buys: opens the sheet for the sku on both stores and finishes the transaction as a consumable', async () => {
    const result = buy('tarry.tip.meal');
    await new Promise((r) => setTimeout(r, 0));
    expect(m.requestPurchase).toHaveBeenCalledWith({ request: { apple: { sku: 'tarry.tip.meal' }, google: { skus: ['tarry.tip.meal'] } }, type: 'in-app' });
    const purchase = { productId: 'tarry.tip.meal', purchaseState: 'purchased' };
    onPurchase({ productId: 'something.else', purchaseState: 'purchased' }); // another product is ignored
    onPurchase(purchase);
    expect(await result).toEqual({ ok: true, value: 'purchased' });
    expect(m.finishTransaction).toHaveBeenCalledWith({ purchase, isConsumable: true });
    expect(removed).toHaveBeenCalledTimes(2);
  });

  it('does not finish a pending purchase', async () => {
    const result = buy('s');
    await new Promise((r) => setTimeout(r, 0));
    onPurchase({ productId: 's', purchaseState: 'pending' });
    expect(await result).toEqual({ ok: true, value: 'pending' });
    expect(m.finishTransaction).not.toHaveBeenCalled();
  });

  it('maps cancelled, deferred and other errors', async () => {
    for (const [code, expected] of [['user-cancelled', { ok: true, value: 'cancelled' }], ['deferred-payment', { ok: true, value: 'pending' }], ['network-error', { ok: false, reason: 'failed' }]] as const) {
      const result = buy('s');
      await new Promise((r) => setTimeout(r, 0));
      onError({ code });
      expect(await result).toEqual(expected);
    }
  });

  it('fails when finishing the paid transaction fails, or when the sheet cannot open', async () => {
    m.finishTransaction.mockRejectedValueOnce(new Error('x'));
    const a = buy('s');
    await new Promise((r) => setTimeout(r, 0));
    onPurchase({ productId: 's', purchaseState: 'purchased' });
    expect(await a).toEqual({ ok: false, reason: 'failed' });
    m.requestPurchase.mockRejectedValueOnce({ code: 'not-prepared' });
    expect(await buy('s')).toEqual({ ok: false, reason: 'failed' });
  });

  it('disconnects without throwing', async () => {
    m.endConnection.mockRejectedValueOnce(new Error('x'));
    await expect(disconnect()).resolves.toBeUndefined();
  });
});

describe('native module missing', () => {
  it('answers unavailable everywhere instead of throwing', async () => {
    jest.resetModules();
    jest.doMock('expo-iap', () => {
      throw new Error("Cannot find native module 'ExpoIap'");
    });
    const bare = require('./iap') as typeof import('./iap');
    expect(await bare.connect()).toEqual({ ok: false, reason: 'unavailable' });
    expect(await bare.loadProducts(['a'])).toEqual({ ok: false, reason: 'unavailable' });
    expect(await bare.buy('a')).toEqual({ ok: false, reason: 'unavailable' });
    await expect(bare.disconnect()).resolves.toBeUndefined();
    jest.dontMock('expo-iap');
  });
});
