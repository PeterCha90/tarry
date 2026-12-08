import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { tokens } from '@tarry/shared';
import type { ThemeAccountPort } from '../data/ports';

export type ThemePref = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

interface ThemeCtx {
  pref: ThemePref;
  theme: ResolvedTheme;
  /** The user picked a theme here: apply, remember, and send it to the account. */
  setPref(p: ThemePref): void;
  /** Apply a value read from the account (another device chose it); never sent back. */
  adopt(p: ThemePref): void;
}

const Ctx = createContext<ThemeCtx | null>(null);
const STORAGE_KEY = 'tarry.theme';
const PENDING_KEY = 'tarry.pc.themePending';

/** Set by <ThemeSync> while signed in (live client only). */
let accountPort: ThemeAccountPort | null = null;
export function setThemeAccountPort(port: ThemeAccountPort | null): void {
  accountPort = port;
}

export function readThemePending(): boolean {
  try {
    return localStorage.getItem(PENDING_KEY) === '1';
  } catch {
    return false;
  }
}
export function writeThemePending(v: boolean): void {
  try {
    if (v) localStorage.setItem(PENDING_KEY, '1');
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Reconcile the local theme with the account's (pure, unit-tested):
 *  - a choice that never reached the account (offline / signed out) wins and is pushed
 *  - otherwise the account value wins (it may have been changed on the phone)
 *  - the account never had one: share an explicit local choice, keep 'system' to ourselves
 */
export function decideTheme(input: { local: ThemePref; pending: boolean; remote: ThemePref | null }): { apply: ThemePref; push: boolean } {
  const { local, pending, remote } = input;
  if (pending) return { apply: local, push: true };
  if (remote) return { apply: remote, push: false };
  return { apply: local, push: local !== 'system' };
}

export function readPref(): ThemePref {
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

  const adopt = useCallback((p: ThemePref) => {
    setPrefState(p);
    try {
      localStorage.setItem(STORAGE_KEY, p);
    } catch {
      /* ignore */
    }
  }, []);

  const setPref = useCallback(
    (p: ThemePref) => {
      adopt(p);
      writeThemePending(true);
      const port = accountPort;
      if (port) void port.set(p).then(() => writeThemePending(false), () => undefined);
    },
    [adopt],
  );

  const value = useMemo(() => ({ pref, theme, setPref, adopt }), [pref, theme, setPref, adopt]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme must be used inside <ThemeProvider>');
  return v;
}
