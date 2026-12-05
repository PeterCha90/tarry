/**
 * Placeholder dog avatars (PROF-1). One spec drives both the react-native-svg renderer
 * (`DogAvatar`) and the checked-in `assets/dogs/dog-XX.svg` files (`scripts/generate-dogs.ts`),
 * so they can never drift. The PC app ships its own set; file names/preset ids are identical
 * (`dog-01` .. `dog-10`) so the two can be unified later.
 *
 * This module is dependency free on purpose: Node runs it directly for the generator script.
 */

export type EarStyle = 'floppy' | 'pointy' | 'round';
export type PatchStyle = 'none' | 'eye' | 'forehead' | 'spots';

export interface DogSpec {
  id: string;
  name: string;
  bg: string;
  coat: string;
  coat2: string;
  ear: string;
  earStyle: EarStyle;
  patch: PatchStyle;
  patchColor: string;
  tongue: boolean;
}

export const DOG_SPECS: readonly DogSpec[] = [
  { id: 'dog-01', name: '보리', bg: '#FDEBDA', coat: '#C98F55', coat2: '#F3DDBF', ear: '#9A6434', earStyle: 'floppy', patch: 'none', patchColor: '#9A6434', tongue: true },
  { id: 'dog-02', name: '몽이', bg: '#E6F0FB', coat: '#FBF7F1', coat2: '#FFFFFF', ear: '#E9DFD0', earStyle: 'round', patch: 'none', patchColor: '#E9DFD0', tongue: false },
  { id: 'dog-03', name: '콩이', bg: '#F1EDE7', coat: '#4A423C', coat2: '#8B7C6E', ear: '#2E2924', earStyle: 'floppy', patch: 'none', patchColor: '#2E2924', tongue: true },
  { id: 'dog-04', name: '초코', bg: '#FBE8F2', coat: '#7A4A32', coat2: '#B58563', ear: '#5B3320', earStyle: 'floppy', patch: 'none', patchColor: '#5B3320', tongue: false },
  { id: 'dog-05', name: '두부', bg: '#E5F5EA', coat: '#F6EBD9', coat2: '#FFFAF0', ear: '#E8D3B3', earStyle: 'round', patch: 'eye', patchColor: '#D9B98A', tongue: true },
  { id: 'dog-06', name: '별이', bg: '#FFF4D6', coat: '#E7B65C', coat2: '#F8E2B0', ear: '#C58F2E', earStyle: 'floppy', patch: 'forehead', patchColor: '#F8E2B0', tongue: true },
  { id: 'dog-07', name: '루이', bg: '#E0F4F6', coat: '#8F9AA6', coat2: '#F4F6F8', ear: '#5F6975', earStyle: 'pointy', patch: 'forehead', patchColor: '#F4F6F8', tongue: false },
  { id: 'dog-08', name: '하늘', bg: '#EFEAFB', coat: '#B9C4D0', coat2: '#EEF2F6', ear: '#8A97A6', earStyle: 'pointy', patch: 'none', patchColor: '#8A97A6', tongue: true },
  { id: 'dog-09', name: '점박이', bg: '#FDE7E5', coat: '#FFFFFF', coat2: '#FFFFFF', ear: '#2E2924', earStyle: 'floppy', patch: 'spots', patchColor: '#2E2924', tongue: true },
  { id: 'dog-10', name: '단풍', bg: '#F9DE90', coat: '#D9783A', coat2: '#FBEEDC', ear: '#B85A14', earStyle: 'pointy', patch: 'none', patchColor: '#B85A14', tongue: false },
];

export const DOG_PRESET_IDS = DOG_SPECS.map((d) => d.id);

export function dogSpecById(id: string | null | undefined): DogSpec | undefined {
  return DOG_SPECS.find((d) => d.id === id);
}

export type DogShape =
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: string; opacity?: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill: string; opacity?: number; rotate?: number }
  | { kind: 'path'; d: string; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number };

const DARK = '#2A2622';

/** Ordered shapes (back to front) in a 120x120 viewBox. */
export function dogShapes(s: DogSpec): DogShape[] {
  const out: DogShape[] = [{ kind: 'circle', cx: 60, cy: 60, r: 60, fill: s.bg }];

  // ears (behind head)
  if (s.earStyle === 'floppy') {
    out.push({ kind: 'ellipse', cx: 28, cy: 56, rx: 12, ry: 24, fill: s.ear, rotate: 14 });
    out.push({ kind: 'ellipse', cx: 92, cy: 56, rx: 12, ry: 24, fill: s.ear, rotate: -14 });
  } else if (s.earStyle === 'pointy') {
    out.push({ kind: 'path', d: 'M28 56 L30 20 L56 38 Z', fill: s.ear });
    out.push({ kind: 'path', d: 'M92 56 L90 20 L64 38 Z', fill: s.ear });
    out.push({ kind: 'path', d: 'M33 46 L34 29 L47 38 Z', fill: s.coat2, opacity: 0.55 });
    out.push({ kind: 'path', d: 'M87 46 L86 29 L73 38 Z', fill: s.coat2, opacity: 0.55 });
  } else {
    out.push({ kind: 'circle', cx: 32, cy: 38, r: 13, fill: s.ear });
    out.push({ kind: 'circle', cx: 88, cy: 38, r: 13, fill: s.ear });
  }

  // head + muzzle
  out.push({ kind: 'ellipse', cx: 60, cy: 66, rx: 35, ry: 33, fill: s.coat });
  if (s.patch === 'forehead') {
    out.push({ kind: 'path', d: 'M60 34 C54 44 54 54 57 62 L63 62 C66 54 66 44 60 34 Z', fill: s.patchColor });
  }
  if (s.patch === 'eye') {
    out.push({ kind: 'ellipse', cx: 74, cy: 60, rx: 10, ry: 11, fill: s.patchColor, rotate: -10 });
  }
  if (s.patch === 'spots') {
    out.push({ kind: 'circle', cx: 80, cy: 44, r: 7, fill: s.patchColor });
    out.push({ kind: 'circle', cx: 40, cy: 50, r: 5, fill: s.patchColor });
    out.push({ kind: 'circle', cx: 52, cy: 36, r: 3.5, fill: s.patchColor });
  }
  out.push({ kind: 'ellipse', cx: 60, cy: 80, rx: 18, ry: 14, fill: s.coat2 });

  // cheeks
  out.push({ kind: 'circle', cx: 38, cy: 78, r: 6, fill: '#F29A9A', opacity: 0.35 });
  out.push({ kind: 'circle', cx: 82, cy: 78, r: 6, fill: '#F29A9A', opacity: 0.35 });

  // eyes
  out.push({ kind: 'circle', cx: 46, cy: 62, r: 4.6, fill: DARK });
  out.push({ kind: 'circle', cx: 74, cy: 62, r: 4.6, fill: DARK });
  out.push({ kind: 'circle', cx: 47.6, cy: 60.4, r: 1.5, fill: '#FFFFFF' });
  out.push({ kind: 'circle', cx: 75.6, cy: 60.4, r: 1.5, fill: '#FFFFFF' });

  // tongue (behind mouth line), nose, mouth
  if (s.tongue) {
    out.push({ kind: 'path', d: 'M54 88 C54 98 66 98 66 88 Z', fill: '#EE7F8A' });
  }
  out.push({ kind: 'ellipse', cx: 60, cy: 74, rx: 6, ry: 4.4, fill: DARK });
  out.push({ kind: 'path', d: 'M60 78 L60 83 M60 83 C56 88 50 86 49 83 M60 83 C64 88 70 86 71 83', stroke: DARK, strokeWidth: 2, fill: 'none' });
  return out;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

/** Standalone SVG document string for `assets/dogs/<id>.svg`. */
export function dogSvgString(s: DogSpec): string {
  const body = dogShapes(s)
    .map((sh) => {
      const op = sh.opacity !== undefined ? ` opacity="${n(sh.opacity)}"` : '';
      if (sh.kind === 'circle') return `  <circle cx="${n(sh.cx)}" cy="${n(sh.cy)}" r="${n(sh.r)}" fill="${sh.fill}"${op}/>`;
      if (sh.kind === 'ellipse') {
        const rot = sh.rotate ? ` transform="rotate(${n(sh.rotate)} ${n(sh.cx)} ${n(sh.cy)})"` : '';
        return `  <ellipse cx="${n(sh.cx)}" cy="${n(sh.cy)}" rx="${n(sh.rx)}" ry="${n(sh.ry)}" fill="${sh.fill}"${op}${rot}/>`;
      }
      const stroke = sh.stroke ? ` stroke="${sh.stroke}" stroke-width="${n(sh.strokeWidth ?? 1)}" stroke-linecap="round" stroke-linejoin="round"` : '';
      return `  <path d="${sh.d}" fill="${sh.fill ?? 'none'}"${stroke}${op}/>`;
    })
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="${s.name}">\n  <title>${s.name}</title>\n${body}\n</svg>\n`;
}
