import { Appearance, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import SettingsTab from '@/app/(tabs)/settings';
import { renderScreen } from '@/test/utils';
import { ThemeProvider, useTheme } from '@/theme';
import {
  THEME_PENDING_KEY,
  THEME_PREF_KEY,
  bootstrapThemePref,
  currentThemePref,
  parseThemePref,
  reconcileTheme,
  resetThemePref,
  setThemePort,
  setThemePref,
  syncThemeWithAccount,
  type ThemePref,
  type ThemePort,
} from '@/theme/pref';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: jest.fn(() => 'light') }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mockScheme = require('react-native/Libraries/Utilities/useColorScheme').default as jest.Mock;
const store = (globalThis as unknown as { __secureStore: Map<string, string> }).__secureStore;

function Probe() {
  return <Text testID="probe">{useTheme().name}</Text>;
}
const tree = (forced?: 'dark') => (
  <ThemeProvider forced={forced}>
    <Probe />
  </ThemeProvider>
);

beforeEach(() => {
  store.clear();
  mockScheme.mockReturnValue('light');
  jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  resetThemePref('system');
});
afterEach(() => jest.restoreAllMocks());

describe('theme preference', () => {
  it('parses unknown values as system', () => {
    expect(parseThemePref('dark')).toBe('dark');
    expect(parseThemePref('nope')).toBe('system');
    expect(parseThemePref(null)).toBe('system');
  });

  it('system follows the OS scheme live', async () => {
    const view = await render(tree());
    expect(screen.getByTestId('probe').props.children).toBe('light');
    mockScheme.mockReturnValue('dark');
    await view.rerender(tree());
    expect(screen.getByTestId('probe').props.children).toBe('dark');
  });

  it('an explicit choice beats the OS scheme, and applies at once', async () => {
    mockScheme.mockReturnValue('dark');
    await render(tree());
    await act(() => setThemePref('light'));
    expect(screen.getByTestId('probe').props.children).toBe('light');
    expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('light');
    await act(() => setThemePref('system'));
    expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('auto');
    expect(screen.getByTestId('probe').props.children).toBe('dark');
  });

  it('forced still wins', async () => {
    await act(() => setThemePref('light'));
    await render(tree('dark'));
    expect(screen.getByTestId('probe').props.children).toBe('dark');
  });

  it('persists and is restored by bootstrap', async () => {
    await setThemePref('dark');
    expect(store.get(THEME_PREF_KEY)).toBe('dark');
    resetThemePref('system');
    expect(await bootstrapThemePref()).toBe('dark');
    expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('dark');
  });

  it('defaults to system when nothing is saved', async () => {
    expect(await bootstrapThemePref()).toBe('system');
  });

  it('settings: picking Dark saves the choice', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('테마 / Theme')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('theme-dark'));
    expect(store.get(THEME_PREF_KEY)).toBe('dark');
  });

  it('settings: the theme is one row of three choices, with the chosen one marked', async () => {
    await renderScreen(<SettingsTab />);
    const checked = (pref: string) => screen.getByTestId(`theme-${pref}`).props.accessibilityState?.checked;
    expect(screen.getByTestId('theme-dark').props.accessibilityRole).toBe('radio');
    expect([checked('system'), checked('light'), checked('dark')]).toEqual([true, false, false]);
    await fireEvent.press(screen.getByTestId('theme-dark'));
    await waitFor(() => expect([checked('system'), checked('light'), checked('dark')]).toEqual([false, false, true]));
  });
});

describe('theme account sync', () => {
  const fakePort = (initial: ThemePref | null, opts: { failSet?: boolean; failGet?: boolean } = {}) => {
    let value = initial;
    const port: ThemePort & { value: () => ThemePref | null } = {
      get: jest.fn(async () => {
        if (opts.failGet) throw new Error('offline');
        return value;
      }),
      set: jest.fn(async (p: ThemePref) => {
        if (opts.failSet) throw new Error('offline');
        value = p;
      }),
      value: () => value,
    };
    return port;
  };

  it('reconciles: pending local wins, then the account, then an explicit local choice', () => {
    expect(reconcileTheme('dark', true, 'light')).toEqual({ pref: 'dark', push: true });
    expect(reconcileTheme('dark', false, 'light')).toEqual({ pref: 'light', push: false });
    expect(reconcileTheme('dark', false, null)).toEqual({ pref: 'dark', push: true });
    expect(reconcileTheme('system', false, null)).toEqual({ pref: 'system', push: false });
  });

  it('adopts a theme picked on another device', async () => {
    const port = fakePort('dark');
    await syncThemeWithAccount(port);
    expect(currentThemePref()).toBe('dark');
    expect(store.get(THEME_PREF_KEY)).toBe('dark');
    expect(port.set).not.toHaveBeenCalled();
  });

  it('sends a choice to the account, and retries it after an offline pick', async () => {
    const port = fakePort('light', { failSet: true });
    setThemePort(port);
    await setThemePref('dark');
    expect(store.get(THEME_PENDING_KEY)).toBe('1');

    const online = fakePort('light');
    await syncThemeWithAccount(online);
    expect(currentThemePref()).toBe('dark');
    expect(online.value()).toBe('dark');
    expect(store.has(THEME_PENDING_KEY)).toBe(false);
  });

  it('keeps the local theme when the account cannot be read', async () => {
    await setThemePref('light');
    await syncThemeWithAccount(fakePort('dark', { failGet: true }));
    expect(currentThemePref()).toBe('light');
  });
});
