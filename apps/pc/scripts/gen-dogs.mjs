#!/usr/bin/env node
// Generates the 10 original dog avatar illustrations (src/assets/dogs/dog-01..10.svg).
// Output is committed; re-run `node scripts/gen-dogs.mjs` after editing the parameters.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assets', 'dogs');
mkdirSync(outDir, { recursive: true });

const INK = '#3A2D28';
const PINK = '#F5A3A3';

/** Left ear path; the right one is mirrored around x=128. */
const ears = {
  pointy: (c, inner) => ({
    back: `<path d="M66 118 L56 46 L112 86 Z" fill="${c}"/><path d="M190 118 L200 46 L144 86 Z" fill="${c}"/>`,
    front: `<path d="M72 106 L66 64 L100 88 Z" fill="${inner}"/><path d="M184 106 L190 64 L156 88 Z" fill="${inner}"/>`,
  }),
  tall: (c, inner) => ({
    back: `<path d="M60 124 L46 34 L116 82 Z" fill="${c}"/><path d="M196 124 L210 34 L140 82 Z" fill="${c}"/>`,
    front: `<path d="M68 108 L58 58 L102 88 Z" fill="${inner}"/><path d="M188 108 L198 58 L154 88 Z" fill="${inner}"/>`,
  }),
  floppy: (c) => ({
    back: `<ellipse cx="64" cy="140" rx="25" ry="50" transform="rotate(10 64 140)" fill="${c}"/><ellipse cx="192" cy="140" rx="25" ry="50" transform="rotate(-10 192 140)" fill="${c}"/>`,
    front: '',
  }),
  long: (c) => ({
    back: `<path d="M78 96 C40 96 36 170 52 204 C74 206 90 160 92 112 Z" fill="${c}"/><path d="M178 96 C216 96 220 170 204 204 C182 206 166 160 164 112 Z" fill="${c}"/>`,
    front: '',
  }),
  folded: (c) => ({
    back: `<path d="M70 90 C46 88 44 126 54 140 C76 136 88 112 90 96 Z" fill="${c}"/><path d="M186 90 C210 88 212 126 202 140 C180 136 168 112 166 96 Z" fill="${c}"/>`,
    front: '',
  }),
  semi: (c) => ({
    back: `<path d="M74 104 L62 56 C86 52 102 72 106 92 Z" fill="${c}"/><path d="M182 104 L194 56 C170 52 154 72 150 92 Z" fill="${c}"/>`,
    front: '',
  }),
  puffs: (c) => ({
    back: `<circle cx="56" cy="148" r="30" fill="${c}"/><circle cx="200" cy="148" r="30" fill="${c}"/><circle cx="128" cy="68" r="40" fill="${c}"/><circle cx="86" cy="84" r="26" fill="${c}"/><circle cx="170" cy="84" r="26" fill="${c}"/>`,
    front: '',
  }),
};

function dog({ bg, head, ear, earColor, earInner, muzzle, nose = INK, eye = INK, extras = '', overHead = '', tongue = false, cheeks = true, brows = '' }) {
  const e = ears[ear](earColor, earInner ?? PINK);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" role="img">
  <circle cx="128" cy="128" r="128" fill="${bg}"/>
  <g>
    ${e.back}
    <ellipse cx="128" cy="140" rx="68" ry="62" fill="${head}"/>
    ${e.front}
    ${overHead}
    <ellipse cx="128" cy="164" rx="36" ry="28" fill="${muzzle}"/>
    ${extras}
    ${cheeks ? `<ellipse cx="82" cy="164" rx="11" ry="7" fill="${PINK}" opacity=".55"/><ellipse cx="174" cy="164" rx="11" ry="7" fill="${PINK}" opacity=".55"/>` : ''}
    <circle cx="100" cy="138" r="8" fill="${eye}"/><circle cx="156" cy="138" r="8" fill="${eye}"/>
    <circle cx="102.5" cy="135" r="2.6" fill="#fff"/><circle cx="158.5" cy="135" r="2.6" fill="#fff"/>
    ${brows}
    <path d="M118 154 Q128 148 138 154 Q134 164 128 164 Q122 164 118 154 Z" fill="${nose}"/>
    <path d="M128 164 L128 172 M128 172 Q118 182 110 174 M128 172 Q138 182 146 174" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>
    ${tongue ? `<path d="M120 178 Q128 200 136 178 Z" fill="#F07C8B"/><path d="M128 178 L128 190" stroke="#D95F72" stroke-width="2" stroke-linecap="round"/>` : ''}
  </g>
</svg>
`;
}

const eyePatch = (c) =>
  `<ellipse cx="100" cy="138" rx="17" ry="18" fill="${c}"/><ellipse cx="156" cy="138" rx="17" ry="18" fill="${c}"/>`;
const spots = (c, pts) => pts.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join('');

const dogs = [
  // 01 Shiba: orange, cream muzzle + cheeks, pointy ears
  dog({
    bg: '#FDE8CF', head: '#E8A25B', ear: 'pointy', earColor: '#E8A25B', earInner: '#FBE4C8', muzzle: '#FFF3E2',
    overHead: `<path d="M128 84 C98 88 70 110 66 140 C86 128 106 134 128 134 C150 134 170 128 190 140 C186 110 158 88 128 84 Z" fill="#E8A25B"/><path d="M66 150 C74 176 96 188 128 188 C160 188 182 176 190 150 C176 170 152 176 128 176 C104 176 80 170 66 150 Z" fill="#FFF3E2"/>`,
    extras: `<ellipse cx="100" cy="116" rx="7" ry="4" fill="#FFF3E2"/><ellipse cx="156" cy="116" rx="7" ry="4" fill="#FFF3E2"/>`,
    tongue: true,
  }),
  // 02 Golden retriever: golden, floppy ears
  dog({ bg: '#FFF1C9', head: '#F0C466', ear: 'floppy', earColor: '#D9A23F', muzzle: '#FBE3A4', tongue: true }),
  // 03 Pug: fawn with dark mask, folded ears
  dog({
    bg: '#E7E3F8', head: '#E9CFA4', ear: 'folded', earColor: '#4A3B36', muzzle: '#4A3B36', nose: '#1F1715',
    extras: `<path d="M96 116 Q128 104 160 116" stroke="#C7A878" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M104 104 Q128 94 152 104" stroke="#C7A878" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    eye: '#1F1715', tongue: false,
  }),
  // 04 Dalmatian: white, black spots, small floppy ears
  dog({
    bg: '#DDF0EA', head: '#FFFFFF', ear: 'floppy', earColor: '#2F2926', muzzle: '#F3F0EC',
    extras: spots('#2F2926', [[80, 116, 8], [172, 112, 10], [96, 184, 5], [166, 188, 6], [128, 104, 5]]), tongue: true,
  }),
  // 05 Husky: grey/white mask, blue eyes, tall ears
  dog({
    bg: '#DCEBFB', head: '#8E9AA8', ear: 'tall', earColor: '#6E7A88', earInner: '#E9EDF2', muzzle: '#FFFFFF', eye: '#2F6FC0',
    overHead: `<path d="M128 88 C96 90 72 112 68 140 C84 134 100 150 110 168 C118 178 138 178 146 168 C156 150 172 134 188 140 C184 112 160 90 128 88 Z" fill="#FFFFFF" opacity="0"/><path d="M128 80 C94 82 70 108 68 140 C90 120 110 128 128 150 C146 128 166 120 188 140 C186 108 162 82 128 80 Z" fill="#6E7A88"/><path d="M104 168 C114 186 142 186 152 168 C150 150 106 150 104 168 Z" fill="#FFFFFF"/><ellipse cx="100" cy="138" rx="20" ry="18" fill="#FFFFFF"/><ellipse cx="156" cy="138" rx="20" ry="18" fill="#FFFFFF"/>`,
    tongue: true,
  }),
  // 06 Poodle: apricot, fluffy puffs
  dog({
    bg: '#FBE0E6', head: '#F2C79D', ear: 'puffs', earColor: '#EBB988', muzzle: '#FBE5CC',
    overHead: `<circle cx="128" cy="90" r="30" fill="#F2C79D"/><circle cx="100" cy="100" r="18" fill="#F2C79D"/><circle cx="156" cy="100" r="18" fill="#F2C79D"/>`, tongue: false,
  }),
  // 07 Corgi: orange/white blaze, tall rounded ears
  dog({
    bg: '#E4F3D8', head: '#E9A55E', ear: 'tall', earColor: '#E9A55E', earInner: '#FFD9C0', muzzle: '#FFFFFF',
    overHead: `<path d="M128 90 C118 110 112 128 108 150 C116 176 140 176 148 150 C144 128 138 110 128 90 Z" fill="#FFFFFF"/>`, tongue: true,
  }),
  // 08 Beagle: tricolor, long brown ears
  dog({
    bg: '#FFE9D9', head: '#FFFFFF', ear: 'long', earColor: '#9A5B34', muzzle: '#F6E6D0',
    overHead: `<path d="M128 78 C92 80 70 104 68 136 C84 120 104 112 128 112 C152 112 172 120 188 136 C186 104 164 80 128 78 Z" fill="#C98A52"/>`,
    extras: `<ellipse cx="128" cy="130" rx="10" ry="22" fill="#FFFFFF"/>`, tongue: false,
  }),
  // 09 Border collie: black/white blaze, semi-erect ears
  dog({
    bg: '#E9E4DC', head: '#2F2B2A', ear: 'semi', earColor: '#2F2B2A', muzzle: '#FFFFFF', eye: '#6B3D1E',
    overHead: `<path d="M128 84 L146 140 C140 176 116 176 110 140 Z" fill="#FFFFFF"/>`,
    extras: `<ellipse cx="100" cy="138" rx="12" ry="12" fill="#2F2B2A"/><ellipse cx="156" cy="138" rx="12" ry="12" fill="#2F2B2A"/>`,
    cheeks: false, tongue: true,
  }),
  // 10 Chocolate dachshund: chocolate, long ears, tan brows
  dog({
    bg: '#F3E1D3', head: '#7A4A2C', ear: 'long', earColor: '#5C3520', muzzle: '#B9824F', nose: '#1F1715', eye: '#1F1715',
    brows: `<circle cx="100" cy="118" r="5" fill="#B9824F"/><circle cx="156" cy="118" r="5" fill="#B9824F"/>`, tongue: false,
  }),
];

dogs.forEach((svg, i) => {
  const file = join(outDir, `dog-${String(i + 1).padStart(2, '0')}.svg`);
  writeFileSync(file, svg);
});
console.log(`wrote ${dogs.length} dogs to ${outDir}`);
