import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { useThemePref } from './pref';
import {
  colorsFor,
  gap,
  motion,
  radius,
  spacing,
  statusFor,
  tonesFor,
  typography,
  type ThemeColors,
  type ThemeName,
  type Tone,
  type ToneColors,
} from '@tarry/shared/tokens';

/** Notepaper tokens for the Todo sheet; values mirror `--paper-*` in apps/pc/src/styles/base.css. */
export interface PaperTokens {
  bg: string;
  text: string;
  rule: string;
  margin: string;
  tape: string;
  shadow: string;
  shadowOpacity: number;
}

const paperLight: PaperTokens = {
  bg: '#fbf6e8',
  text: '#2a2622',
  rule: 'rgba(80, 120, 200, 0.28)',
  margin: 'rgba(215, 95, 95, 0.55)',
  tape: 'rgba(247, 210, 110, 0.88)',
  shadow: '#46321e',
  shadowOpacity: 0.14,
};

const paperDark: PaperTokens = {
  bg: '#2b2724',
  text: '#efe8de',
  rule: 'rgba(160, 190, 240, 0.16)',
  margin: 'rgba(210, 110, 110, 0.4)',
  tape: 'rgba(214, 178, 90, 0.7)',
  shadow: '#000000',
  shadowOpacity: 0.45,
};

export interface Theme {
  paper: PaperTokens;
  name: ThemeName;
  isDark: boolean;
  colors: ThemeColors;
  tones: Record<Tone, ToneColors>;
  status: ReturnType<typeof statusFor>;
  spacing: typeof spacing;
  gap: typeof gap;
  radius: typeof radius;
  motion: typeof motion;
  type: typeof typography.scale;
  weight: typeof typography.fontWeight;
}

export function buildTheme(name: ThemeName): Theme {
  return {
    name,
    paper: name === 'dark' ? paperDark : paperLight,
    isDark: name === 'dark',
    colors: colorsFor(name),
    tones: tonesFor(name),
    status: statusFor(name),
    spacing,
    gap,
    radius,
    motion,
    type: typography.scale,
    weight: typography.fontWeight,
  };
}

const ThemeContext = createContext<Theme>(buildTheme('light'));

export function ThemeProvider({ children, forced }: { children: ReactNode; forced?: ThemeName }) {
  const scheme = useColorScheme();
  const { pref } = useThemePref();
  // `forced` (tests) wins, then the user's choice; System follows the OS scheme live.
  const name: ThemeName = forced ?? (pref === 'system' ? (scheme === 'dark' ? 'dark' : 'light') : pref);
  const theme = useMemo(() => buildTheme(name), [name]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export { useThemePref, bootstrapThemePref, setThemePref, type ThemePref } from './pref';
