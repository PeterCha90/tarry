import { createSupportPort, type IapHelper } from './supportPort';

const PRICES = { 'tarry.tip.coffee': '₩2,900', 'tarry.tip.meal': '₩9,900', 'tarry.tip.chicken': '₩24,900' };
const helper = (over: Partial<IapHelper> = {}): IapHelper => ({
  connect: jest.fn(async () => ({ ok: true as const, value: undefined })),
  loadProducts: jest.fn(async () => ({ ok: true as const, value: PRICES })),
  buy: jest.fn(async () => ({ ok: true as const, value: 'purchased' as const })),
  disconnect: jest.fn(async () => undefined),
  ...over,
});

describe('support port (real adapter)', () => {
  it('starts idle with no prices, then holds the store prices', async () => {
    const port = createSupportPort(helper());
    expect(port.state.getSnapshot()).toEqual({ status: 'idle', tiers: [{ id: 'coffee', price: null }, { id: 'meal', price: null }, { id: 'chicken', price: null }] });
    await port.load();
    expect(port.state.getSnapshot()).toEqual({ status: 'ready', tiers: [{ id: 'coffee', price: '₩2,900' }, { id: 'meal', price: '₩9,900' }, { id: 'chicken', price: '₩24,900' }] });
  });

  it('shares one load between callers', async () => {
    const h = helper();
    const port = createSupportPort(h);
    await Promise.all([port.load(), port.load()]);
    await port.load();
    expect(h.connect).toHaveBeenCalledTimes(1);
  });

  it('is unavailable when the store cannot connect, fails, or knows none of the products', async () => {
    for (const h of [
      helper({ connect: jest.fn(async () => ({ ok: false as const, reason: 'unavailable' as const })) }),
      helper({ loadProducts: jest.fn(async () => ({ ok: false as const, reason: 'unavailable' as const })) }),
      helper({ loadProducts: jest.fn(async () => ({ ok: true as const, value: {} })) }),
    ]) {
      const port = createSupportPort(h);
      await port.load();
      expect(port.state.getSnapshot().status).toBe('unavailable');
      const res = await port.buy('coffee');
      expect(res).toEqual({ ok: false, error: '지금은 스토어에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.' });
      expect(h.buy).not.toHaveBeenCalled();
    }
  });

  it('buys the tier’s store product and passes the outcome through', async () => {
    const h = helper();
    const port = createSupportPort(h);
    await port.load();
    expect(await port.buy('chicken')).toEqual({ ok: true, value: { outcome: 'purchased' } });
    expect(h.buy).toHaveBeenCalledWith('tarry.tip.chicken');
    (h.buy as jest.Mock).mockResolvedValueOnce({ ok: true, value: 'cancelled' });
    expect(await port.buy('meal')).toEqual({ ok: true, value: { outcome: 'cancelled' } });
  });

  it('turns a failed purchase into a localized message', async () => {
    const port = createSupportPort(helper({ buy: jest.fn(async () => ({ ok: false as const, reason: 'failed' as const })) }));
    await port.load();
    expect(await port.buy('coffee')).toEqual({ ok: false, error: '결제를 마치지 못했어요. 잠시 후 다시 시도해 주세요.' });
  });

  it('release closes the connection and goes back to idle', async () => {
    const h = helper();
    const port = createSupportPort(h);
    await port.load();
    await port.release();
    expect(h.disconnect).toHaveBeenCalled();
    expect(port.state.getSnapshot().status).toBe('idle');
  });
});
