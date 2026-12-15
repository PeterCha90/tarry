/**
 * Painted agent-profile presets (PROF-1). Ids, labels, colours and eye positions come from
 * `@tarry/shared` (DOG_PRESET_META) so the PC app shows the same dogs; the pictures are bundled
 * here because Metro needs static `require`s.
 */
import { DEFAULT_DOG_ID, DOG_PRESET_META, type DogPresetMeta } from '@tarry/shared';

export interface DogArt extends DogPresetMeta {
  /** Portrait */
  source: number;
  /** Same portrait with the eyes painted out (floating avatar draws moving pupils on it) */
  baseSource: number;
}

const SOURCES: Record<string, [number, number]> = {
  'dog-01': [require('../../assets/dogs/dog-01.webp'), require('../../assets/dogs/dog-01-base.webp')],
  'dog-02': [require('../../assets/dogs/dog-02.webp'), require('../../assets/dogs/dog-02-base.webp')],
  'dog-03': [require('../../assets/dogs/dog-03.webp'), require('../../assets/dogs/dog-03-base.webp')],
  'dog-04': [require('../../assets/dogs/dog-04.webp'), require('../../assets/dogs/dog-04-base.webp')],
  'dog-05': [require('../../assets/dogs/dog-05.webp'), require('../../assets/dogs/dog-05-base.webp')],
  'dog-06': [require('../../assets/dogs/dog-06.webp'), require('../../assets/dogs/dog-06-base.webp')],
  'dog-07': [require('../../assets/dogs/dog-07.webp'), require('../../assets/dogs/dog-07-base.webp')],
  'dog-08': [require('../../assets/dogs/dog-08.webp'), require('../../assets/dogs/dog-08-base.webp')],
  'dog-09': [require('../../assets/dogs/dog-09.webp'), require('../../assets/dogs/dog-09-base.webp')],
  'dog-10': [require('../../assets/dogs/dog-10.webp'), require('../../assets/dogs/dog-10-base.webp')],
  'dog-11': [require('../../assets/dogs/dog-11.webp'), require('../../assets/dogs/dog-11-base.webp')],
};

export const DOG_ART: readonly DogArt[] = DOG_PRESET_META.map((m) => {
  const [source, baseSource] = SOURCES[m.id]!;
  return { ...m, source, baseSource };
});

export function dogArtById(id: string | null | undefined): DogArt {
  return DOG_ART.find((d) => d.id === id) ?? DOG_ART.find((d) => d.id === DEFAULT_DOG_ID)!;
}
