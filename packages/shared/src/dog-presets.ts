/**
 * Agent profile presets (PRD PROF-1): ids stored in `agent_profiles.preset_id`, shared by PC and mobile.
 * The pictures themselves live in each app (bundler-specific); this module only carries what both
 * apps must agree on.
 *
 * Every preset has two pictures: `dog-XX` (the portrait) and `dog-XX-base` (the same portrait with
 * the eyes painted out). `eyes` says where the eyes were, so an app can draw its own pupils on the
 * base picture and move them (the floating avatar looks at the pointer).
 */

/** One eye, in fractions of the picture's width (cx, r) and height (cy). */
export interface DogEye {
  cx: number;
  cy: number;
  r: number;
}

export interface DogPresetMeta {
  /** Stored in agent_profiles.preset_id */
  id: string;
  /** Korean display name (the breed) */
  label: string;
  /** Flat background colour of the picture (avatar ring, app-icon background) */
  bg: string;
  /** Pupil colour */
  eyeColor: string;
  /** Left and right eye; null when no eye-less base picture exists for this preset */
  eyes: readonly [DogEye, DogEye] | null;
}

export const DOG_PRESET_META: readonly DogPresetMeta[] = [
  { id: 'dog-01', label: '시바', bg: '#6FA3A0', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-02', label: '골든 리트리버', bg: '#7D8FA6', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-03', label: '퍼그', bg: '#D9A6A6', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-04', label: '달마시안', bg: '#D9583E', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-05', label: '허스키', bg: '#B7A9C9', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-06', label: '푸들', bg: '#C2785A', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-07', label: '코기', bg: '#EAD38C', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-08', label: '비글', bg: '#9FB394', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-09', label: '보더 콜리', bg: '#C99A4B', eyeColor: '#1E1A17', eyes: null },
  { id: 'dog-10', label: '닥스훈트', bg: '#B8AE9F', eyeColor: '#1E1A17', eyes: null },
];

export const DEFAULT_DOG_ID = 'dog-01';
export const DOG_PRESET_IDS: readonly string[] = DOG_PRESET_META.map((d) => d.id);

export function dogMetaById(id: string | null | undefined): DogPresetMeta | undefined {
  return DOG_PRESET_META.find((d) => d.id === id);
}

/**
 * Where a pupil sits when it looks toward a point. `dx`, `dy` is the direction (any length, e.g.
 * pointer minus eye centre in screen pixels); the pupil moves at most `maxShift` (fraction of the eye
 * radius) and moves less for nearby points so it does not twitch at the centre.
 */
export function pupilOffset(dx: number, dy: number, maxShift = 0.45, nearPx = 160): { x: number; y: number } {
  const d = Math.hypot(dx, dy);
  if (d < 0.5) return { x: 0, y: 0 };
  const k = Math.min(1, d / nearPx) * maxShift;
  return { x: (dx / d) * k, y: (dy / d) * k };
}
