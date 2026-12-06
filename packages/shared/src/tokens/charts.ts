/**
 * Chart palettes: 10 categorical colors, 9 sequential ramps x 5 steps, 2 diverging ramps.
 * Renderers assign colors in order; agents never pick colors (GUI-7).
 */
import type { ThemeName } from './colors.js';

/** 10 categorical colors, ordered for max adjacent contrast. */
export const categoricalLight = [
  '#E8833A', // orange
  '#3B7DD8', // blue
  '#2E9455', // green
  '#C0498B', // magenta
  '#8A6FD1', // violet
  '#D6A21A', // amber
  '#1F9DAA', // teal
  '#D8453D', // red
  '#7C8C3A', // olive
  '#7A6E62', // warm gray
] as const;

export const categoricalDark = [
  '#F29A55',
  '#6AA3EE',
  '#52BB7C',
  '#E072AC',
  '#A992E8',
  '#E7B94A',
  '#4FC0CC',
  '#EF6B62',
  '#A3B456',
  '#A9A096',
] as const;

export const CATEGORICAL_COUNT = 10;

export const SEQUENTIAL_NAMES = [
  'orange',
  'blue',
  'green',
  'magenta',
  'violet',
  'amber',
  'teal',
  'red',
  'gray',
] as const;
export type SequentialName = (typeof SEQUENTIAL_NAMES)[number];

/** 5 steps, index 0 = lowest value. Light theme: pale -> deep. */
export const sequentialLight: Record<SequentialName, readonly [string, string, string, string, string]> = {
  orange: ['#FDEBDA', '#F9C99B', '#F2A15E', '#E8833A', '#B85A14'],
  blue: ['#E6F0FB', '#B7D3F3', '#7FAEE8', '#3B7DD8', '#1F4F96'],
  green: ['#E5F5EA', '#B4E0C2', '#78C595', '#2E9455', '#176037'],
  magenta: ['#FBE8F2', '#F1BDD9', '#DF86B8', '#C0498B', '#8A2A62'],
  violet: ['#EFEAFB', '#CFC3F1', '#AB98E3', '#8A6FD1', '#5A3FA0'],
  amber: ['#FFF4D6', '#F9DE90', '#EDC24A', '#D6A21A', '#9A700A'],
  teal: ['#E0F4F6', '#A7DDE2', '#62C0CA', '#1F9DAA', '#12626B'],
  red: ['#FDE7E5', '#F6BDB8', '#EA8880', '#D8453D', '#9E2620'],
  gray: ['#F1EDE7', '#D8D1C7', '#B3A99C', '#7A6E62', '#4A443D'],
};

/** Dark theme: dim -> bright (low values recede into the dark surface). */
export const sequentialDark: Record<SequentialName, readonly [string, string, string, string, string]> = {
  orange: ['#3A2616', '#7A4719', '#B96A2A', '#F29A55', '#FFCFA3'],
  blue: ['#172A42', '#25496F', '#3F77B8', '#6AA3EE', '#B5D3FA'],
  green: ['#15301F', '#235A37', '#36895A', '#52BB7C', '#A5E0BA'],
  magenta: ['#3A1B2C', '#6F2F55', '#A64B82', '#E072AC', '#F6BDDA'],
  violet: ['#272041', '#4A3D84', '#7561BF', '#A992E8', '#D6CBF5'],
  amber: ['#3A2A08', '#6E5110', '#A57F1B', '#E7B94A', '#F8E0A0'],
  teal: ['#10303A', '#1D5A66', '#2F8E9C', '#4FC0CC', '#A6E2E8'],
  red: ['#3E1B19', '#722F2B', '#AE4A43', '#EF6B62', '#F8B7B2'],
  gray: ['#2C2824', '#4D463F', '#7D756B', '#A9A096', '#DDD6CC'],
};

/** Diverging: negative -> neutral -> positive (7 steps). */
export const divergingLight = ['#B8352E', '#E0766E', '#F4BDB8', '#F1EDE7', '#B1D5F0', '#5B9BD8', '#1F5FA8'] as const;
export const divergingDark = ['#EF6B62', '#B6544D', '#6D2D29', '#2C2824', '#25496F', '#3F77B8', '#6AA3EE'] as const;

export type ChartPaletteKind = 'categorical' | 'sequential' | 'diverging';

export function categoricalFor(theme: ThemeName): readonly string[] {
  return theme === 'dark' ? categoricalDark : categoricalLight;
}
export function sequentialFor(theme: ThemeName) {
  return theme === 'dark' ? sequentialDark : sequentialLight;
}
export function divergingFor(theme: ThemeName): readonly string[] {
  return theme === 'dark' ? divergingDark : divergingLight;
}

/** Color for series/slice `index` (wraps after 10). */
export function categoricalColor(index: number, theme: ThemeName = 'light'): string {
  const list = categoricalFor(theme);
  return list[((index % list.length) + list.length) % list.length] as string;
}

/** Sequential ramp for the i-th series (wraps after 9). */
export function sequentialRamp(index: number, theme: ThemeName = 'light'): readonly string[] {
  const set = sequentialFor(theme);
  const name = SEQUENTIAL_NAMES[((index % 9) + 9) % 9] as SequentialName;
  return set[name];
}

/** Map a value in [min,max] to a step color of a sequential ramp (for heatmaps). */
export function sequentialStep(
  value: number,
  min: number,
  max: number,
  rampName: SequentialName = 'orange',
  theme: ThemeName = 'light',
): string {
  const ramp = sequentialFor(theme)[rampName];
  if (!(max > min)) return ramp[0];
  const t = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return ramp[Math.min(ramp.length - 1, Math.floor(t * ramp.length))] as string;
}
