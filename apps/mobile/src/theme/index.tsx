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

export interface Theme {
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
