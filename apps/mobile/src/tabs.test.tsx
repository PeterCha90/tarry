import { act } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import TabsLayout from '@/app/(tabs)/_layout';
import Index from '@/app/(tabs)/index';
import NotFound from '@/app/+not-found';
import { createMockPorts, type MockOptions } from '@/data/mock';
import { TarryDataProvider } from '@/data/hooks';
import type { TarryPorts } from '@/data/ports';
import { createStore } from '@/data/store';
import { resetPetPrefs } from '@/features/pet/petPrefs';
import { resetAppState } from '@/state/app';
import { ThemeProvider } from '@/theme';
import { ToastProvider } from '@/ui/Toast';
// last: it swaps in its own reanimated mock (no `Keyframe`) for whatever is imported after it
import { renderRouter, screen } from 'expo-router/testing-library';

// the real router: which tabs exist and where `/` goes are its business
jest.unmock('expo-router');
jest.unmock('expo-linking');
// counts how often the walking dog's module (and so three.js) is loaded
const mockStripLoaded = jest.fn();
jest.mock('@/features/pet/PetWalkStrip', () => {
  mockStripLoaded();
  return jest.requireActual('@/features/pet/PetWalkStrip');
});
// the tab bar reads the inset context, which the shared mock does not have
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const stub = (name: string) => () => <View testID={`stub-${name}`} />;

let app: Awaited<ReturnType<typeof renderRouter>>;
/** The router's own view of where it is (added to what `renderRouter` returns). */
const pathname = () => (app as unknown as { getPathname(): string }).getPathname();

async function renderApp(options: MockOptions = {}, prepare?: (ports: TarryPorts) => void, initialUrl = '/', routes?: Record<string, () => React.JSX.Element>) {
  resetAppState();
  resetPetPrefs();
  const mock = createMockPorts({ signedIn: true, streamDelayMs: 0, latencyMs: 0, ...options });
  prepare?.(mock.ports);
  app = await renderRouter(
    {
      '(tabs)/_layout': TabsLayout,
      '(tabs)/index': Index,
      '(tabs)/todo': stub('todo'),
      '(tabs)/bookmark': stub('bookmark'),
      '(tabs)/calendar': stub('calendar'),
      '(tabs)/archive': stub('archive'),
      '(tabs)/settings': stub('settings'),
      '+not-found': NotFound,
      ...routes,
    },
    {
      initialUrl,
      wrapper: ({ children }) => (
        <GestureHandlerRootView>
          <ThemeProvider>
            <TarryDataProvider ports={mock.ports}>
              <ToastProvider>{children}</ToastProvider>
            </TarryDataProvider>
          </ThemeProvider>
        </GestureHandlerRootView>
      ),
    },
  );
  return mock;
}

const tabIds = () => screen.queryAllByTestId(/^tab-/).map((n) => n.props.testID as string);
const WITHOUT_AI = ['tab-todo', 'tab-bookmark', 'tab-calendar', 'tab-archive', 'tab-settings'];

/** The room each mounted tab leaves for the dog, by the tab's screen. */
const floors = () =>
  screen.queryAllByTestId('pet-scene', { includeHiddenElements: true }).map((n) => (StyleSheet.flatten(n.props.style) as { paddingBottom: number }).paddingBottom);

describe('the puppy on the tabs', () => {
  // first in the file: a module once loaded stays loaded
  it('switched off: no dog, no floor, and three.js is never loaded', async () => {
    await renderApp({ ai: false }, () => resetPetPrefs({ shown: false }));
    await act(async () => router.navigate('/calendar'));
    expect(screen.queryByTestId('pet-walk')).toBeNull();
    expect(floors()).toEqual([0, 0]);
    expect(tabIds()).toEqual(WITHOUT_AI);
    expect(mockStripLoaded).not.toHaveBeenCalled();
  });

  it('switched on: the dog walks on Todo and not on Settings, and only its tabs make room', async () => {
    await renderApp({ ai: false });
    expect(screen.getByTestId('pet-walk')).toBeTruthy();
    expect(floors()).toEqual([72]);
    await act(async () => router.navigate('/settings'));
    expect(screen.queryByTestId('pet-walk')).toBeNull();
    // Todo keeps its height while another tab is in front
    expect(floors().sort()).toEqual([0, 72]);
  });
});

describe('tabs without AI', () => {
  it('has no chat tab, and `/` goes to Todo without ever making a conversation', async () => {
    let ensure!: jest.SpyInstance;
    await renderApp({ ai: false }, (p) => (ensure = jest.spyOn(p.chat, 'ensureConversation')));
    expect(tabIds()).toEqual(WITHOUT_AI);
    expect(pathname()).toBe('/todo');
    expect(screen.getByTestId('stub-todo')).toBeTruthy();
    expect(screen.queryByTestId('chat-screen')).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });

  it('back from another tab lands on Todo and stays there: the hidden chat tab is not a way back', async () => {
    await renderApp({ ai: false });
    await act(async () => router.navigate('/settings'));
    expect(pathname()).toBe('/settings');
    await act(async () => router.back());
    expect(pathname()).toBe('/todo');
    expect(router.canGoBack()).toBe(false);
  });
});

describe('tabs with AI', () => {
  it('puts the chat first, six tabs in all, and `/` is the chat', async () => {
    await renderApp();
    expect(tabIds()).toEqual(['tab-index', ...WITHOUT_AI]);
    expect(pathname()).toBe('/');
    expect(screen.getByTestId('chat-screen')).toBeTruthy();
  });

  it('shows and hides the chat tab as AI is turned on and off', async () => {
    const { controls } = await renderApp({ ai: false });
    await act(async () => controls.setAiEnabled(true));
    expect(tabIds()).toEqual(['tab-index', ...WITHOUT_AI]);
    // turning it on does not pull the person off the tab they are on
    expect(pathname()).toBe('/todo');
    await act(async () => router.navigate('/'));
    expect(screen.getByTestId('chat-screen')).toBeTruthy();

    await act(async () => controls.setAiEnabled(false));
    expect(tabIds()).toEqual(WITHOUT_AI);
    expect(pathname()).toBe('/todo');
  });

  it('stays on a blank screen and goes nowhere while AI is not known yet', async () => {
    let ensure!: jest.SpyInstance;
    await renderApp({}, (p) => {
      const unknown = { ...p.core.state.getSnapshot(), aiEnabled: null };
      p.core.state = { getSnapshot: () => unknown, subscribe: () => () => undefined };
      ensure = jest.spyOn(p.chat, 'ensureConversation');
    });
    expect(pathname()).toBe('/');
    expect(screen.getByTestId('home-pending')).toBeTruthy();
    expect(screen.queryByTestId('tab-index')).toBeNull();
    expect(screen.queryByTestId('chat-screen')).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });
});

describe('after sign-in', () => {
  it('does not send an unregistered phone to a pairing screen', async () => {
    // a route only so that a push to the removed screen would show
    await renderApp({ ai: false }, (p) => (p.devices.state = createStore({ ...p.devices.state.getSnapshot(), thisDeviceId: null, registration: 'pending' as const })), '/', { pair: stub('pair') });
    await act(async () => {});
    expect(pathname()).toBe('/todo');
    expect(screen.queryByTestId('stub-pair')).toBeNull();
  });
});

describe('AI known only after launch', () => {
  it.each([
    [true, '/', 'chat-screen'],
    [false, '/todo', 'stub-todo'],
  ])('AI turns out to be %s: `/` was waiting and ends up at %s', async (on, path, shown) => {
    let publish!: (on: boolean) => void;
    await renderApp({}, (p) => {
      let status = { ...p.core.state.getSnapshot(), aiEnabled: null as boolean | null };
      const listeners = new Set<() => void>();
      p.core.state = { getSnapshot: () => status, subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)) };
      publish = (on) => {
        status = { ...status, aiEnabled: on };
        listeners.forEach((l) => l());
      };
    });
    expect(screen.getByTestId('home-pending')).toBeTruthy();
    expect(tabIds()).toEqual(WITHOUT_AI);
    await act(async () => publish(on));
    expect(tabIds()).toEqual(on ? ['tab-index', ...WITHOUT_AI] : WITHOUT_AI);
    expect(pathname()).toBe(path);
    expect(screen.getByTestId(shown)).toBeTruthy();
  });
});

describe('a link with no screen', () => {
  // `/pair?code=…` is what an older PC app still shows as a QR code
  it.each(['/pair?code=123456', '/nothing-here'])('%s opens the chat with AI on', async (url) => {
    await renderApp({}, undefined, url);
    expect(pathname()).toBe('/');
    expect(screen.getByTestId('chat-screen')).toBeTruthy();
  });

  it.each(['/pair?code=123456', '/nothing-here'])('%s opens Todo without AI', async (url) => {
    await renderApp({ ai: false }, undefined, url);
    expect(pathname()).toBe('/todo');
    expect(screen.getByTestId('stub-todo')).toBeTruthy();
  });
});
