/** The only things the main window and the dog's window tell each other. */

/** From Tarry to the dog: how it looks and what there is to give it. */
export interface PetLook {
  /** Size against the grown dog, 0.6 to 1. */
  scale: number;
  /** What "Feed" spends now, or null when there is nothing to give. */
  feed: 'feed' | 'treat' | null;
  /** Item ids, empty until there is a shop. */
  wearing: readonly string[];
}

/** From the dog to Tarry. */
const DID = ['ready', 'feed', 'treat', 'play', 'open', 'home', 'failed'] as const;
/** `failed`: the dog could not start (no model or no WebGL). */
export type PetDid = (typeof DID)[number];

export const PET_LOOK_EVENT = 'pet-look';
export const PET_DID_EVENT = 'pet-did';

export const FIRST_LOOK: PetLook = { scale: 0.6, feed: null, wearing: [] };

/** A look as it arrived: whatever is wrong in it falls back, field by field. */
export function readLook(value: unknown): PetLook {
  const { scale, feed, wearing } = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof PetLook, unknown>>;
  return {
    scale: typeof scale === 'number' && !Number.isNaN(scale) ? Math.min(1, Math.max(FIRST_LOOK.scale, scale)) : FIRST_LOOK.scale,
    feed: feed === 'feed' || feed === 'treat' ? feed : null,
    wearing: Array.isArray(wearing) ? wearing.filter((id): id is string => typeof id === 'string') : [],
  };
}

/** A report as it arrived, or null when it is none of the dog's words. */
export const readDid = (value: unknown): PetDid | null => DID.find((did) => did === value) ?? null;
