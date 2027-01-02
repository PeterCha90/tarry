import { describe, expect, it } from 'vitest';
import { ALL_FLAGS, SHIPPED_FLAGS } from './release.js';

describe('the release flags', () => {
  it('a later stage needs the earlier ones', () => {
    for (const f of [SHIPPED_FLAGS, ALL_FLAGS]) {
      if (f.gems) expect(f.petSync).toBe(true);
      if (f.paidGems) expect(f.gems).toBe(true);
    }
    expect(Object.values(ALL_FLAGS).every(Boolean)).toBe(true);
  });

  it('ships with every stage off', () => {
    expect(SHIPPED_FLAGS).toEqual({ petSync: false, gems: false, paidGems: false });
  });
});
