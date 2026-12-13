type Iap = typeof import('./iap');
type Mock = Record<'configure' | 'getProducts' | 'purchaseStoreProduct', jest.Mock>;

/** Fresh module graph per test: `iap.ts` keeps "configured" state and reads the keys from env at import. */
function setup(env: Record<string, string> = { EXPO_PUBLIC_REVENUECAT_IOS_KEY: 'test-key' }): { iap: Iap; purchases: Mock } {
  jest.resetModules();
  delete process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
  delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
  Object.assign(process.env, env);
  // no isolateModules: iap.ts requires the library lazily, so both must come from the registry reset above
  const purchases = (require('react-native-purchases') as { default: Mock }).default;
  const result = { iap: require('./iap') as Iap, purchases };
  return result;
}

const coffee = { identifier: 'tarry.tip.coffee', priceString: '₩2,900' };

describe('native store helper', () => {
  it('configures once per process, and answers unavailable without a key', async () => {
    const { iap, purchases } = setup();
    expect(await iap.connect()).toEqual({ ok: true, value: undefined });
    expect(await iap.connect()).toEqual({ ok: true, value: undefined });
    expect(purchases.configure).toHaveBeenCalledTimes(1);
    expect(purchases.configure).toHaveBeenCalledWith({ apiKey: 'test-key' });
    expect(await setup({}).iap.connect()).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('answers unavailable when configure throws, and before connect', async () => {
    const { iap, purchases } = setup();
    expect(await iap.loadProducts(['a'])).toEqual({ ok: false, reason: 'unavailable' });
    expect(await iap.buy('a')).toEqual({ ok: false, reason: 'unavailable' });
    purchases.configure.mockImplementationOnce(() => {
      throw new Error('x');
    });
    expect(await iap.connect()).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('loads localized prices per product id as non-subscription products', async () => {
    const { iap, purchases } = setup();
    await iap.connect();
    purchases.getProducts.mockResolvedValueOnce([coffee]);
    expect(await iap.loadProducts(['tarry.tip.coffee', 'tarry.tip.meal'])).toEqual({ ok: true, value: { 'tarry.tip.coffee': '₩2,900' } });
    expect(purchases.getProducts).toHaveBeenCalledWith(['tarry.tip.coffee', 'tarry.tip.meal'], 'NON_SUBSCRIPTION');
    purchases.getProducts.mockRejectedValueOnce(new Error('x'));
    expect(await iap.loadProducts(['a'])).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('buys a product loaded earlier, or fetches it by id', async () => {
    const { iap, purchases } = setup();
    await iap.connect();
    purchases.getProducts.mockResolvedValueOnce([coffee]);
    await iap.loadProducts(['tarry.tip.coffee']);
    expect(await iap.buy('tarry.tip.coffee')).toEqual({ ok: true, value: 'purchased' });
    expect(purchases.purchaseStoreProduct).toHaveBeenCalledWith(coffee);
    purchases.getProducts.mockClear();
    purchases.getProducts.mockResolvedValueOnce([{ identifier: 'tarry.tip.meal' }]);
    await iap.buy('tarry.tip.meal');
    expect(purchases.getProducts).toHaveBeenCalledWith(['tarry.tip.meal'], 'NON_SUBSCRIPTION');
    expect(await iap.buy('unknown')).toEqual({ ok: false, reason: 'failed' });
  });

  it('maps cancelled, pending and other errors', async () => {
    const { iap, purchases } = setup();
    await iap.connect();
    purchases.getProducts.mockResolvedValue([coffee]);
    for (const [error, expected] of [
      [{ code: '1', userCancelled: true }, { ok: true, value: 'cancelled' }],
      [{ code: '20' }, { ok: true, value: 'pending' }],
      [{ code: '2' }, { ok: false, reason: 'failed' }],
    ] as const) {
      purchases.purchaseStoreProduct.mockRejectedValueOnce(error);
      expect(await iap.buy('tarry.tip.coffee')).toEqual(expected);
    }
  });

  it('disconnects without throwing', async () => {
    await expect(setup().iap.disconnect()).resolves.toBeUndefined();
  });
});

describe('native module missing', () => {
  it('answers unavailable everywhere instead of throwing', async () => {
    jest.resetModules();
    process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'test-key';
    jest.doMock('react-native-purchases', () => {
      throw new Error('Cannot find native module');
    });
    const bare = require('./iap') as Iap;
    expect(await bare.connect()).toEqual({ ok: false, reason: 'unavailable' });
    expect(await bare.loadProducts(['a'])).toEqual({ ok: false, reason: 'unavailable' });
    expect(await bare.buy('a')).toEqual({ ok: false, reason: 'unavailable' });
    await expect(bare.disconnect()).resolves.toBeUndefined();
    jest.dontMock('react-native-purchases');
  });
});
