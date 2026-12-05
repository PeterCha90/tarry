import { useEffect, useState, type CSSProperties } from 'react';
import {
  chartHeight,
  colorsFor,
  gap,
  radius,
  scrollMaxHeight,
  statusFor,
  tonesFor,
  typography,
  TONES,
  categoricalColor,
  divergingFor,
  sequentialRamp,
  type ChartPaletteKind,
  type ThemeName,
} from '@tarry/shared/tokens';

export type ThemeSetting = ThemeName | 'system';

const px = (n: number) => `${n}px`;

/**
 * CSS custom properties for a theme, built from `@tarry/shared/tokens`. Set on the surface root so
 * everything below (our CSS and the Astryx components) follows light/dark. Agents never choose
 * colors; every color in the renderer comes from here.
 */
export function themeVars(theme: ThemeName): CSSProperties {
  const c = colorsFor(theme);
  const vars: Record<string, string> = {
    colorScheme: theme,
    '--a2-bg': c.bg,
    '--a2-surface': c.surface,
    '--a2-surface-raised': c.surfaceRaised,
    '--a2-surface-sunken': c.surfaceSunken,
    '--a2-border': c.border,
    '--a2-border-strong': c.borderStrong,
    '--a2-text': c.text,
    '--a2-text-muted': c.textMuted,
    '--a2-text-inverse': c.textInverse,
    '--a2-primary': c.primary,
    '--a2-primary-hover': c.primaryHover,
    '--a2-primary-text': c.primaryText,
    '--a2-primary-subtle': c.primarySubtle,
    '--a2-focus': c.focusRing,
    '--a2-overlay': c.overlay,
    '--a2-font-sans': typography.fontFamily.sans,
    '--a2-font-mono': typography.fontFamily.mono,
    // Astryx follows our accent.
    '--color-accent': c.primary,
  };
  const tones = tonesFor(theme);
  for (const t of TONES) {
    vars[`--a2-tone-${t}-bg`] = tones[t].bg;
    vars[`--a2-tone-${t}-fg`] = tones[t].fg;
    vars[`--a2-tone-${t}-border`] = tones[t].border;
    vars[`--a2-tone-${t}-solid`] = tones[t].solid;
  }
  const st = statusFor(theme);
  for (const [k, v] of Object.entries(st)) vars[`--a2-status-${k}`] = v;
  for (const [k, v] of Object.entries(gap)) vars[`--a2-gap-${k}`] = px(v);
  for (const [k, v] of Object.entries(radius)) vars[`--a2-radius-${k}`] = px(v);
  for (const [k, v] of Object.entries(scrollMaxHeight)) vars[`--a2-scroll-${k}`] = px(v);
  for (const [k, v] of Object.entries(chartHeight)) vars[`--a2-chart-${k}`] = px(v);
  for (const [k, v] of Object.entries(typography.scale)) {
    vars[`--a2-fs-${k}`] = px(v.fontSize);
    vars[`--a2-lh-${k}`] = px(v.lineHeight);
  }
  return vars as CSSProperties;
}

/** Resolves `system` using `prefers-color-scheme` and follows changes. */
export function useResolvedTheme(setting: ThemeSetting): ThemeName {
  const [system, setSystem] = useState<ThemeName>(() => readSystemTheme());
  useEffect(() => {
    if (setting !== 'system' || typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setSystem(mq.matches ? 'dark' : 'light');
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [setting]);
  return setting === 'system' ? system : setting;
}

function readSystemTheme(): ThemeName {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Colors for `n` series/slices. The renderer assigns them in order; the agent only picks the
 * palette kind. `categorical` wraps after 10; `sequential` steps one hue ramp; `diverging` spreads
 * across the diverging ramp.
 */
export function paletteColors(n: number, kind: ChartPaletteKind | undefined, theme: ThemeName): string[] {
  const count = Math.max(1, n);
  if (kind === 'sequential') {
    const ramp = sequentialRamp(0, theme);
    // Skip the faintest step so the lowest value stays visible on the surface.
    return Array.from({ length: count }, (_, i) =>
      ramp[Math.min(ramp.length - 1, 1 + Math.round((count === 1 ? 1 : i / (count - 1)) * (ramp.length - 2)))] as string,
    );
  }
  if (kind === 'diverging') {
    const ramp = divergingFor(theme);
    return Array.from({ length: count }, (_, i) =>
      ramp[Math.round((count === 1 ? 0 : i / (count - 1)) * (ramp.length - 1))] as string,
    );
  }
  return Array.from({ length: count }, (_, i) => categoricalColor(i, theme));
}
