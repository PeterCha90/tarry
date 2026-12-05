import { createContext, useContext } from 'react';
import { Platform, StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';
import {
  categoricalFor,
  colorsFor,
  gap,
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

export type { ThemeName, Tone };

export interface Theme {
  name: ThemeName;
  colors: ThemeColors;
  tones: Record<Tone, ToneColors>;
  status: ReturnType<typeof statusFor>;
  categorical: readonly string[];
}

const themes: Record<ThemeName, Theme> = {
  light: {
    name: 'light',
    colors: colorsFor('light'),
    tones: tonesFor('light'),
    status: statusFor('light'),
    categorical: categoricalFor('light'),
  },
  dark: {
    name: 'dark',
    colors: colorsFor('dark'),
    tones: tonesFor('dark'),
    status: statusFor('dark'),
    categorical: categoricalFor('dark'),
  },
};

export function getTheme(name: ThemeName): Theme {
  return themes[name];
}

/** Optional override (`colorScheme` prop of the surface); null = follow the system. */
export const ThemeNameContext = createContext<ThemeName | null>(null);

export function useTheme(): Theme {
  const override = useContext(ThemeNameContext);
  const scheme = useColorScheme();
  return themes[override ?? (scheme === 'dark' ? 'dark' : 'light')];
}

export { gap, radius, spacing };

export const monoFont = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

type Scale = keyof typeof typography.scale;

/** Typography preset (size + line height) from the shared tokens. */
export function textStyle(theme: Theme, scale: Scale, extra?: TextStyle): TextStyle {
  const s = typography.scale[scale];
  return { fontSize: s.fontSize, lineHeight: s.lineHeight, color: theme.colors.text, ...extra };
}

/**
 * Per-theme style sheets, created once per theme object and reused by every component
 * instance (cheap inside a chat FlatList).
 *
 *   const useStyles = themedStyles((t) => ({ box: { backgroundColor: t.colors.surface } }));
 *   const { t, s } = useStyles();
 */
type AnyStyle = ViewStyle | TextStyle | ImageStyle;
export function themedStyles<T extends Record<string, AnyStyle>>(factory: (t: Theme) => T) {
  const cache = new WeakMap<Theme, T>();
  return function useStyles(): { t: Theme; s: T } {
    const t = useTheme();
    let s = cache.get(t);
    if (!s) {
      s = StyleSheet.create(factory(t));
      cache.set(t, s);
    }
    return { t, s };
  };
}

export function toneColors(theme: Theme, tone: Tone | undefined): ToneColors {
  return theme.tones[tone ?? 'neutral'];
}
