import { outcomeFromErrorCode, outcomeFromPurchaseState, pricesBySku } from './iapMapping';

describe('store answers to outcomes', () => {
  it('reads user-cancelled as cancelled, never as an error', () => {
    expect(outcomeFromErrorCode('user-cancelled')).toBe('cancelled');
  });
  it('reads Ask to Buy / deferred payment as pending', () => {
    expect(outcomeFromErrorCode('deferred-payment')).toBe('pending');
    expect(outcomeFromErrorCode('pending')).toBe('pending');
  });
  it('leaves everything else a failure', () => {
    for (const code of ['network-error', 'item-unavailable', 'already-owned', 'unknown', undefined, null, 42]) expect(outcomeFromErrorCode(code)).toBeNull();
  });
  it('only a pending purchase state is not yet paid', () => {
    expect(outcomeFromPurchaseState('pending')).toBe('pending');
    expect(outcomeFromPurchaseState('purchased')).toBe('purchased');
    expect(outcomeFromPurchaseState('unknown')).toBe('purchased');
  });
  it('keeps the localized price per product id and drops unpriced products', () => {
    expect(pricesBySku([{ id: 'a', displayPrice: '₩2,800' }, { id: 'b', displayPrice: '' }, { id: 'c' }, { displayPrice: '$1' }])).toEqual({ a: '₩2,800' });
  });
});
