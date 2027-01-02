/**
 * The release flags: how far the puppy's stages have shipped. A later stage needs the earlier
 * ones (docs/superpowers/specs/2027-01-02-puppy-product-and-shop-design.md).
 */
export interface ReleaseFlags {
  /** The puppy's record lives on the server, not only on the device. */
  petSync: boolean;
  /** Gems and the shop. */
  gems: boolean;
  /** Buying gems with money. */
  paidGems: boolean;
}

/** What ships. Turned on by a pull request, never by a date. */
export const SHIPPED_FLAGS: Readonly<ReleaseFlags> = { petSync: false, gems: false, paidGems: false };

/** Mock data and tests. */
export const ALL_FLAGS: Readonly<ReleaseFlags> = { petSync: true, gems: true, paidGems: true };
