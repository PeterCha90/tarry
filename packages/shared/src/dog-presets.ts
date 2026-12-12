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
  /** English display name (the breed) */
  labelEn: string;
  /** Flat background colour of the picture (avatar ring, app-icon background) */
  bg: string;
  /** Pupil colour */
  eyeColor: string;
  /** Left and right eye; null when no eye-less base picture exists for this preset */
  eyes: readonly [DogEye, DogEye] | null;
}

export const DOG_PRESET_META: readonly DogPresetMeta[] = [
  { id: 'dog-01', label: '시바', labelEn: 'Shiba Inu', bg: '#72998E', eyeColor: '#1E1A17', eyes: [{ cx: 0.3852, cy: 0.4235, r: 0.0149 }, { cx: 0.6061, cy: 0.4184, r: 0.0139 }] },
  { id: 'dog-02', label: '골든 리트리버', labelEn: 'Golden Retriever', bg: '#748DA6', eyeColor: '#1E1A17', eyes: [{ cx: 0.3928, cy: 0.3449, r: 0.0144 }, { cx: 0.5993, cy: 0.3438, r: 0.0139 }] },
  { id: 'dog-03', label: '골든두들', labelEn: 'Goldendoodle', bg: '#A3B272', eyeColor: '#1E1A17', eyes: [{ cx: 0.4033, cy: 0.3645, r: 0.0176 }, { cx: 0.5984, cy: 0.3628, r: 0.0171 }] },
  { id: 'dog-04', label: '달마시안', labelEn: 'Dalmatian', bg: '#DF3C2C', eyeColor: '#1E1A17', eyes: [{ cx: 0.3783, cy: 0.4209, r: 0.0167 }, { cx: 0.6202, cy: 0.4161, r: 0.0162 }] },
  { id: 'dog-05', label: '허스키', labelEn: 'Husky', bg: '#D0ABC8', eyeColor: '#1E1A17', eyes: [{ cx: 0.4137, cy: 0.4199, r: 0.0139 }, { cx: 0.5949, cy: 0.4194, r: 0.0128 }] },
  { id: 'dog-06', label: '푸들', labelEn: 'Poodle', bg: '#D75F39', eyeColor: '#1E1A17', eyes: [{ cx: 0.3942, cy: 0.4258, r: 0.0176 }, { cx: 0.5994, cy: 0.4245, r: 0.0169 }] },
  { id: 'dog-07', label: '코기', labelEn: 'Corgi', bg: '#FDD45D', eyeColor: '#1E1A17', eyes: [{ cx: 0.3992, cy: 0.422, r: 0.0143 }, { cx: 0.5992, cy: 0.4191, r: 0.0141 }] },
  { id: 'dog-08', label: '비글', labelEn: 'Beagle', bg: '#A3B272', eyeColor: '#1E1A17', eyes: [{ cx: 0.3855, cy: 0.3781, r: 0.0167 }, { cx: 0.6222, cy: 0.3734, r: 0.0165 }] },
  { id: 'dog-09', label: '보더 콜리', labelEn: 'Border Collie', bg: '#EFA736', eyeColor: '#1E1A17', eyes: [{ cx: 0.4, cy: 0.3978, r: 0.0154 }, { cx: 0.5975, cy: 0.4029, r: 0.0149 }] },
  { id: 'dog-10', label: '닥스훈트', labelEn: 'Dachshund', bg: '#C3A78D', eyeColor: '#1E1A17', eyes: [{ cx: 0.3794, cy: 0.4045, r: 0.0159 }, { cx: 0.6305, cy: 0.3998, r: 0.0156 }] },
  // the goldendoodle's picture in a grey coat, so the eyes sit where dog-03's do
  { id: 'dog-11', label: '회색 골든두들', labelEn: 'Gray Goldendoodle', bg: '#8BB5CF', eyeColor: '#1E1A17', eyes: [{ cx: 0.4033, cy: 0.3645, r: 0.0176 }, { cx: 0.5984, cy: 0.3628, r: 0.0171 }] },
];

/** Breed name of a preset in the given language. */
export function dogLabel(meta: DogPresetMeta, lang: 'ko' | 'en' = 'ko'): string {
  return lang === 'en' ? meta.labelEn : meta.label;
}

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
