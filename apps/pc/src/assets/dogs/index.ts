/**
 * Agent profile presets (PRD PROF-1): painted portraits `dog-XX.webp` plus `dog-XX-base.webp`
 * (same portrait with the eyes painted out, for the floating avatar's moving pupils).
 * Ids, labels, background colours and eye positions come from `@tarry/shared` so PC and mobile agree.
 */
import { DEFAULT_DOG_ID as SHARED_DEFAULT, DOG_PRESET_META, type DogEye } from '@tarry/shared';

export interface DogPreset {
  /** Stored in agent_profile.preset_id */
  id: string;
  /** Korean display name (breed) */
  label: string;
  /** Portrait URL (bundler resolved) */
  src: string;
  /** Portrait with the eyes painted out */
  baseSrc: string;
  /** Eye positions as fractions of the picture; null = no moving pupils */
  eyes: readonly [DogEye, DogEye] | null;
  eyeColor: string;
  /** Flat background colour of the picture */
  bg: string;
}

const urls = import.meta.glob('./dog-*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

export const DOG_PRESETS: readonly DogPreset[] = DOG_PRESET_META.map((m) => ({
  id: m.id,
  label: m.label,
  src: urls[`./${m.id}.webp`] ?? '',
  baseSrc: urls[`./${m.id}-base.webp`] ?? '',
  eyes: m.eyes,
  eyeColor: m.eyeColor,
  bg: m.bg,
}));

export const DEFAULT_DOG_ID = SHARED_DEFAULT;

export function dogById(id: string | null | undefined): DogPreset | undefined {
  return DOG_PRESETS.find((d) => d.id === id);
}
