import { Appearance, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SettingsTab from '@/app/(tabs)/settings';
import { renderScreen } from '@/test/utils';
import { ThemeProvider, useTheme } from '@/theme';
import { THEME_PREF_KEY, bootstrapThemePref, parseThemePref, resetThemePref, setThemePref } from '@/theme/pref';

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
});
