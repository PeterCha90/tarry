import { outcomeFromError, pricesByIdentifier } from './iapMapping';

describe('store answers to outcomes', () => {
  it('reads a cancelled purchase as cancelled, never as an error', () => {
    expect(outcomeFromError({ code: '1' })).toBe('cancelled');
    expect(outcomeFromError({ code: 1 })).toBe('cancelled');
    expect(outcomeFromError({ userCancelled: true })).toBe('cancelled');
  });
  it('reads Ask to Buy / pending payment as pending', () => {
    expect(outcomeFromError({ code: '20' })).toBe('pending');
  });
  it('leaves everything else a failure', () => {
    for (const e of [{ code: '2' }, { code: '5' }, { userCancelled: false }, {}, undefined, null, 42]) expect(outcomeFromError(e)).toBeNull();
  });
  it('keeps the localized price per product id and drops unpriced products', () => {
    expect(pricesByIdentifier([{ identifier: 'a', priceString: '₩2,800' }, { identifier: 'b', priceString: '' }, { identifier: 'c' }, { priceString: '$1' }])).toEqual({ a: '₩2,800' });
  });
});
