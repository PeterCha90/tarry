/** Color tokens. Agents never choose colors; renderers read these. */

export type ThemeName = 'light' | 'dark';

export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textInverse: string;
  primary: string;
  primaryHover: string;
  primaryText: string;
  primarySubtle: string;
  focusRing: string;
  overlay: string;
}

export const lightColors: ThemeColors = {
  bg: '#FBF8F4',
  surface: '#FFFFFF',
  surfaceRaised: '#FFFFFF',
  surfaceSunken: '#F3EEE7',
  border: '#E7E0D6',
  borderStrong: '#CFC6B8',
  text: '#2A2622',
  textMuted: '#6F675D',
  textInverse: '#FFFFFF',
  primary: '#E8833A',
  primaryHover: '#D2711F',
  primaryText: '#FFFFFF',
  primarySubtle: '#FDEBDA',
  focusRing: '#E8833A',
  overlay: 'rgba(42, 38, 34, 0.45)',
};

export const darkColors: ThemeColors = {
  bg: '#171513',
  surface: '#211E1B',
  surfaceRaised: '#2A2622',
  surfaceSunken: '#120F0E',
  border: '#38332E',
  borderStrong: '#4D463F',
  text: '#F3EEE8',
  textMuted: '#A9A096',
  textInverse: '#171513',
  primary: '#F29A55',
  primaryHover: '#F7AE74',
  primaryText: '#1F1308',
  primarySubtle: '#3A2616',
  focusRing: '#F29A55',
  overlay: 'rgba(0, 0, 0, 0.6)',
};

/** Semantic tones used by Badge / Banner / Card / StatTile deltas (`tone` prop). */
export const TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;
export type Tone = (typeof TONES)[number];

export interface ToneColors {
  bg: string;
  fg: string;
  border: string;
  solid: string;
}

export const lightTones: Record<Tone, ToneColors> = {
  neutral: { bg: '#F1EDE7', fg: '#4A443D', border: '#DDD5C9', solid: '#6F675D' },
  info: { bg: '#E6F0FB', fg: '#1D4F8F', border: '#BAD3F0', solid: '#2F6FC0' },
  success: { bg: '#E5F5EA', fg: '#1E6B3A', border: '#B5E0C3', solid: '#2E9455' },
  warning: { bg: '#FFF3D9', fg: '#8A5A00', border: '#F3D890', solid: '#D69200' },
  danger: { bg: '#FDE7E5', fg: '#A32620', border: '#F4B9B4', solid: '#D8453D' },
};

export const darkTones: Record<Tone, ToneColors> = {
  neutral: { bg: '#2C2824', fg: '#D8D1C7', border: '#443E37', solid: '#A9A096' },
  info: { bg: '#172A42', fg: '#A9CBF5', border: '#264B76', solid: '#5A9BE6' },
  success: { bg: '#15301F', fg: '#A5E0BA', border: '#235A37', solid: '#52BB7C' },
  warning: { bg: '#3A2A08', fg: '#F6D58A', border: '#69490F', solid: '#E7B032' },
  danger: { bg: '#3E1B19', fg: '#F6B5B0', border: '#6D2D29', solid: '#EF6B62' },
};

/** Status dot colors (`StatusDot.status`). */
export const lightStatus = { online: '#2E9455', offline: '#A39A8E', busy: '#D69200', error: '#D8453D' } as const;
export const darkStatus = { online: '#52BB7C', offline: '#7D756B', busy: '#E7B032', error: '#EF6B62' } as const;

export function colorsFor(theme: ThemeName): ThemeColors {
  return theme === 'dark' ? darkColors : lightColors;
}
export function tonesFor(theme: ThemeName): Record<Tone, ToneColors> {
  return theme === 'dark' ? darkTones : lightTones;
}
export function statusFor(theme: ThemeName) {
  return theme === 'dark' ? darkStatus : lightStatus;
}
