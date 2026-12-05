import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { tokens } from '@tarry/shared';

export type ThemePref = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

interface ThemeCtx {
  pref: ThemePref;
  theme: ResolvedTheme;
  setPref(p: ThemePref): void;
}

const Ctx = createContext<ThemeCtx | null>(null);
const STORAGE_KEY = 'tarry.theme';

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

function systemTheme(): ResolvedTheme {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Writes every token as a CSS custom property so the stylesheet never hardcodes a value. */
export function applyTokens(theme: ResolvedTheme, root: HTMLElement = document.documentElement): void {
  const c = tokens.colorsFor(theme);
  const set = (k: string, v: string | number) => root.style.setProperty(k, String(v));
  for (const [k, v] of Object.entries(c)) set(`--c-${kebab(k)}`, v);
  for (const [tone, v] of Object.entries(tokens.tonesFor(theme))) {
    set(`--tone-${tone}-bg`, v.bg);
    set(`--tone-${tone}-fg`, v.fg);
    set(`--tone-${tone}-border`, v.border);
    set(`--tone-${tone}-solid`, v.solid);
  }
  for (const [k, v] of Object.entries(tokens.statusFor(theme))) set(`--status-${k}`, v);
  for (const [k, v] of Object.entries(tokens.spacing)) set(`--sp-${k}`, `${v}px`);
  for (const [k, v] of Object.entries(tokens.radius)) set(`--r-${k}`, `${v}px`);
  set('--font-sans', tokens.typography.fontFamily.sans);
  set('--font-mono', tokens.typography.fontFamily.mono);
  for (const [k, v] of Object.entries(tokens.typography.scale)) {
    set(`--fs-${k}`, `${v.fontSize}px`);
    set(`--lh-${k}`, `${v.lineHeight}px`);
  }
  set('--motion-fast', `${tokens.motion.fast}ms`);
  set('--motion-base', `${tokens.motion.base}ms`);
  set('--motion-slow', `${tokens.motion.slow}ms`);
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

function kebab(s: string): string {
  return s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

export function ThemeProvider({ children, initial }: { children: ReactNode; initial?: ThemePref }) {
  const [pref, setPrefState] = useState<ThemePref>(initial ?? readPref);
  const [system, setSystem] = useState<ResolvedTheme>(systemTheme);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = () => setSystem(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const theme: ResolvedTheme = pref === 'system' ? system : pref;
  useEffect(() => applyTokens(theme), [theme]);

  const setPref = useCallback((p: ThemePref) => {
    setPrefState(p);
    try {
      localStorage.setItem(STORAGE_KEY, p);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo(() => ({ pref, theme, setPref }), [pref, theme, setPref]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme must be used inside <ThemeProvider>');
  return v;
}
