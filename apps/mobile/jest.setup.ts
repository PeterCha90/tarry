/* eslint-disable @typescript-eslint/no-require-imports */
import 'react-native-gesture-handler/jestSetup';
import { act } from '@testing-library/react-native';
import { i18n } from '@/i18n';

// Tests run in Korean unless a test switches the language (reset after every test).
void i18n.changeLanguage('ko');
afterEach(async () => {
  if (i18n.language !== 'ko') await act(() => i18n.changeLanguage('ko'));
});

// The keyboard library's own mock: its views are plain Views, its provider renders its children.
jest.mock('react-native-keyboard-controller', () => require('react-native-keyboard-controller/jest'));

// Reanimated is replaced by a light mock (layout animations are inert in tests).
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const RN = require('react-native');
  const strip = (C: React.ComponentType<Record<string, unknown>>) =>
    React.forwardRef(function Animated({ entering, exiting, layout, ...rest }: Record<string, unknown>, ref: unknown) {
      return React.createElement(C, { ...rest, ref });
    });
  const builder: unknown = new Proxy(function () {}, { get: (_t, p) => (p === '__esModule' ? false : builder), apply: () => builder });
  const Animated = { View: strip(RN.View), Text: strip(RN.Text), ScrollView: strip(RN.ScrollView), FlatList: strip(RN.FlatList), Image: strip(RN.Image), createAnimatedComponent: strip };
  const value = (v: unknown) => v;
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    // one object for the life of the component, like the real hook: a value set in a handler survives the next render
    useSharedValue: (v: unknown) => React.useState(() => ({ value: v }))[0],
    // react-native-gesture-handler 3 hook gestures (usePanGesture) check config values with it
    isSharedValue: (v: unknown) => typeof v === 'object' && v !== null && 'value' in v,
    useAnimatedStyle: () => ({}),
    useAnimatedScrollHandler: (h: unknown) => (typeof h === 'function' ? h : (h as { onScroll?: unknown }).onScroll),
    useReducedMotion: () => false,
    // gesture-handler 3 composes hook gestures (useSimultaneousGestures) through it
    useComposedEventHandler: () => undefined,
    withSpring: value,
    withTiming: value,
    withDelay: (_d: number, v: unknown) => v,
    withRepeat: value,
    withSequence: (...v: unknown[]) => v[0],
    cancelAnimation: () => undefined,
    interpolate: (_v: number, _input: number[], output: number[]) => output[0],
    Easing: builder,
    FadeIn: builder, FadeInDown: builder, FadeInUp: builder, FadeOut: builder, FadeOutDown: builder, FadeOutUp: builder,
    SlideInDown: builder, SlideOutDown: builder, LinearTransition: builder,
    Keyframe: function Keyframe() {
      return builder;
    },
  };
});
jest.mock('react-native-worklets', () => ({ __esModule: true, scheduleOnRN: (fn: (...a: unknown[]) => void, ...args: unknown[]) => fn(...args) }));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Swipeable = React.forwardRef(({ children, testID }: { children: React.ReactNode; testID?: string }, _ref: unknown) => React.createElement(View, { testID }, children));
  return { __esModule: true, default: Swipeable, SwipeDirection: { LEFT: 'left', RIGHT: 'right' } };
});

// ---- expo-router -----------------------------------------------------------------
const mockParams: Record<string, string> = {};
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  dismissTo: jest.fn(),
  canGoBack: jest.fn(() => true),
};
jest.mock('expo-router', () => {
  const React = require('react');
  const passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  const Stack = Object.assign(passthrough, { Screen: () => null, Protected: passthrough });
  const Tabs = Object.assign(passthrough, { Screen: () => null });
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
    useIsFocused: () => (globalThis as Record<string, unknown>).__mockFocused !== false,
    Stack,
    Tabs,
    // a host element, so a test can see where a screen sends the person
    Redirect: ({ href }: { href: string }) => React.createElement('Redirect', { testID: 'redirect', href }),
    Link: passthrough,
  };
});
(globalThis as Record<string, unknown>).__mockRouter = mockRouter;
(globalThis as Record<string, unknown>).__mockParams = mockParams;

// ---- native modules ---------------------------------------------------------------
const mockSecureStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockSecureStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockSecureStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockSecureStore.delete(k)),
}));
(globalThis as Record<string, unknown>).__secureStore = mockSecureStore;

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0', extra: { eas: { projectId: 'test-project' } } } } }));
jest.mock('expo-device', () => ({ isDevice: true, deviceName: 'Test iPhone', modelName: 'iPhone' }));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getDevicePushTokenAsync: jest.fn(async () => ({ type: 'ios', data: 'abc123' })),
  unregisterForNotificationsAsync: jest.fn(async () => undefined),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
}));

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: true })) }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'dismiss' })) }));
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate: jest.fn(() => { throw new Error('not in tests'); }) } }));
jest.mock('expo-print', () => ({ printToFileAsync: jest.fn(async () => ({ uri: 'file:///cache/Print/x.pdf', numberOfPages: 1 })) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  const { View } = require('react-native');
  // the mask itself is visual only; render the masked content
  return { __esModule: true, default: ({ children, maskElement: _m, ...rest }: Record<string, unknown>) => React.createElement(View, rest, children) };
});
jest.mock('expo-linking', () => ({ useLinkingURL: () => null, createURL: (p: string) => `tarry://${p}` }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(async () => undefined), hideAsync: jest.fn(async () => undefined) }));

jest.mock('@react-native-community/datetimepicker', () => {
  const React = require('react');
  const Picker = (props: Record<string, unknown>) => React.createElement('DateTimePicker', props);
  return { __esModule: true, default: Picker, DateTimePickerAndroid: { open: jest.fn() } };
});

jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const Icon = (props: { name: string }) => React.createElement('Icon', props);
  return { Ionicons: Icon, MaterialIcons: Icon };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const inset = { top: 0, bottom: 0, left: 0, right: 0 };
  return {
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    SafeAreaView: ({ children, ...p }: { children: React.ReactNode }) => React.createElement('SafeAreaView', p, children),
    useSafeAreaInsets: () => inset,
  };
});

jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: { document: '' } }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));

// react-native-purchases needs its native module at import time; the store is never reached in tests (ports replace it).
jest.mock('react-native-purchases', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    getProducts: jest.fn(async () => []),
    purchaseStoreProduct: jest.fn(async () => ({})),
  },
  PRODUCT_CATEGORY: { NON_SUBSCRIPTION: 'NON_SUBSCRIPTION' },
}));

// react-native-webview: a host view that keeps the latest props (so a test can call `onMessage`) and records what
// the app injects. Read it through `webViewMock` in src/test/utils.tsx.
const mockWebView = { injected: [] as string[], props: null as Record<string, unknown> | null };
(globalThis as Record<string, unknown>).__webViewMock = mockWebView;
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const state = (globalThis as unknown as { __webViewMock: { injected: string[]; props: Record<string, unknown> | null } }).__webViewMock;
  const WebView = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    state.props = props;
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: (js: string) => void state.injected.push(js),
      reload: () => undefined,
      requestFocus: () => undefined,
    }));
    return React.createElement(View, { testID: (props.testID as string | undefined) ?? 'webview' });
  });
  return { __esModule: true, default: WebView, WebView };
});
afterEach(() => {
  mockWebView.injected.length = 0;
  mockWebView.props = null;
});
