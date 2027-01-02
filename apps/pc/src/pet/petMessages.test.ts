import { describe, expect, it } from 'vitest';
import { FIRST_LOOK, PET_DID_EVENT, PET_LOOK_EVENT, readDid, readLook } from './petMessages';

describe('what the two windows tell each other', () => {
  it('keeps a good look as it is', () => {
    const look = { scale: 0.8, feed: 'treat', wearing: ['crown-gold'] };
    expect(readLook(look)).toEqual(look);
  });

  it('falls back field by field', () => {
    expect(readLook({ scale: 9, feed: 'cake', wearing: [1, 'crown-gold'] })).toEqual({ scale: 1, feed: null, wearing: ['crown-gold'] });
    expect(readLook(null)).toEqual(FIRST_LOOK);
    expect(readLook({ scale: 'big', feed: 'feed' })).toEqual({ scale: 0.6, feed: 'feed', wearing: [] });
    expect(readLook({ scale: 0.1, wearing: 'crown' })).toEqual({ scale: 0.6, feed: null, wearing: [] });
    expect(readLook({ scale: NaN }).scale).toBe(0.6);
  });

  it('takes only what the dog can say, a dog that could not start among it', () => {
    for (const did of ['ready', 'feed', 'treat', 'play', 'open', 'home', 'failed']) expect(readDid(did)).toBe(did);
    expect(readDid('bark')).toBeNull();
    expect(readDid({ did: 'feed' })).toBeNull();
  });

  it('has the names both sides use', () => {
    expect([PET_LOOK_EVENT, PET_DID_EVENT]).toEqual(['pet-look', 'pet-did']);
    expect(FIRST_LOOK).toEqual({ scale: 0.6, feed: null, wearing: [] });
  });
});
