/**
 * Agent profile presets (PRD PROF-1). Self-contained so mobile can copy this folder:
 * the `.svg` files are plain 256x256 SVGs (usable with react-native-svg `SvgXml`/`SvgUri`),
 * and `DOG_PRESETS` carries the stable ids stored in `agent_profile.preset_id`.
 */
export interface DogPreset {
  /** Stored in agent_profile.preset_id */
  id: string;
  /** Korean display name */
  label: string;
  /** Resolved asset URL (bundler specific) */
  src: string;
}

const urls = import.meta.glob('./dog-*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const LABELS = ['시바', '골든 리트리버', '퍼그', '달마시안', '허스키', '푸들', '코기', '비글', '보더 콜리', '닥스훈트'];

export const DOG_PRESETS: readonly DogPreset[] = LABELS.map((label, i) => {
  const id = `dog-${String(i + 1).padStart(2, '0')}`;
  return { id, label, src: urls[`./${id}.svg`] ?? '' };
});

export const DEFAULT_DOG_ID = 'dog-01';

export function dogById(id: string | null | undefined): DogPreset | undefined {
  return DOG_PRESETS.find((d) => d.id === id);
}
