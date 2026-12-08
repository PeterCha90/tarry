import { useEffect } from 'react';
import { onAppFocus } from '../data/appFocus';
import { useAuth } from '../data/hooks';
import { useTarryClient } from '../data/provider';
import { decideTheme, readPref, readThemePending, setThemeAccountPort, useTheme, writeThemePending } from './ThemeProvider';

/**
 * Keeps the theme in step with the account while signed in: once after sign-in and again whenever the window
 * comes back to the front, so a theme picked on the phone shows up here. Renders nothing.
 */
export function ThemeSync() {
  const client = useTarryClient();
  const { state } = useAuth();
  const { adopt } = useTheme();
  const port = client.theme ?? null;
  const userId = state.status === 'signedIn' ? state.user.id : null;

  useEffect(() => {
    if (!port || !userId) return;
    setThemeAccountPort(port);
    let alive = true;
    const sync = async () => {
      let remote: Awaited<ReturnType<typeof port.get>>;
      try {
        remote = await port.get();
      } catch {
        return; // offline: keep the local theme
      }
      if (!alive) return;
      const d = decideTheme({ local: readPref(), pending: readThemePending(), remote });
      if (d.apply !== readPref()) adopt(d.apply);
      if (!d.push) return;
      try {
        await port.set(d.apply);
        writeThemePending(false);
      } catch {
        writeThemePending(true);
      }
    };
    void sync();
    const off = onAppFocus(() => void sync());
    return () => {
      alive = false;
      off();
      setThemeAccountPort(null);
    };
  }, [port, userId, adopt]);

  return null;
}
