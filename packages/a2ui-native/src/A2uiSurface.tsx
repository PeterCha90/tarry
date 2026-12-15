import { Component, memo, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { ROOT_COMPONENT_ID, type SurfaceState, type SurfaceStore } from '@tarry/a2ui';
import './components/register.js';
import {
  ComponentsContext,
  DataModelContext,
  RendererContext,
  createRunAction,
  uiStateFor,
  type RendererValue,
} from './context.js';
import { RenderNode } from './node.js';
import { Skeleton } from './components/feedback.js';
import { textStyle, themedStyles, ThemeNameContext, type ThemeName } from './theme.js';
import type { ActionHandler, FilePicker, TarryDataProvider } from './types.js';
import { DEFAULT_LANGUAGE, LanguageContext, dictionaries, type Language } from './i18n.js';

export interface A2uiSurfaceProps {
  /** Surface store (from `@tarry/a2ui`). One store usually holds every surface of a conversation. */
  store: SurfaceStore;
  surfaceId: string;
  /** Data for TodoCard, EventCard, ... (GUI-8). Without it those cards show an "unavailable" note. */
  dataProvider?: TarryDataProvider;
  /** Receives every action (local and agent). Local ones should be handled in the app (GUI-10). */
  onAction?: ActionHandler;
  /** File picker for `FileInput` (e.g. wraps expo-document-picker). */
  pickFile?: FilePicker;
  /** Encrypts what the user types into IdentityRequest / CaptchaRequest. Without it those cards cannot send. */
  sealSecret?: (value: unknown) => Promise<string>;
  /** Force light / dark; follows the system by default. */
  colorScheme?: ThemeName;
  /** Text shown when the surface cannot be rendered (GUI-3 fallback). */
  fallbackText?: string;
  /** Language of every built-in label, date and number format. Agent-provided text is never translated. */
  language?: Language;
}

const useStyles = themedStyles((t) => ({
  fallback: textStyle(t, 'body', { color: t.colors.textMuted }),
  root: { alignSelf: 'stretch' },
}));

function FallbackText({ text }: { text: string }) {
  const { s } = useStyles();
  return <Text style={s.fallback}>{text}</Text>;
}


class SurfaceBoundary extends Component<{ fallbackText: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    if (typeof console !== 'undefined') console.warn('[a2ui-native] surface failed to render', error);
  }
  override render(): ReactNode {
    return this.state.failed ? <FallbackText text={this.props.fallbackText} /> : this.props.children;
  }
}

/**
 * Renders one A2UI surface from a `SurfaceStore` with native components (no WebView).
 * Safe inside a chat FlatList: it is memoized, subscribes only to its own surface, and every
 * component re-renders only when its own definition or the data it reads changes.
 */
export const A2uiSurface = memo(function A2uiSurface({
  store,
  surfaceId,
  dataProvider,
  onAction,
  pickFile,
  sealSecret,
  colorScheme,
  fallbackText,
  language = DEFAULT_LANGUAGE,
}: A2uiSurfaceProps) {
  const state = useSyncExternalStore<SurfaceState | undefined>(
    store.subscribe,
    () => store.getSnapshot().surfaces[surfaceId],
    () => store.getSnapshot().surfaces[surfaceId],
  );

  // the handler is read lazily so a new inline `onAction` does not invalidate every component
  const handlerRef = useRef<ActionHandler | undefined>(onAction);
  handlerRef.current = onAction;

  const value = useMemo<RendererValue>(
    () => ({
      store,
      surfaceId,
      provider: dataProvider,
      pickFile,
      sealSecret,
      uiState: uiStateFor(store, surfaceId),
      runAction: createRunAction(store, surfaceId, () => handlerRef.current),
    }),
    [store, surfaceId, dataProvider, pickFile, sealSecret],
  );

  const text = fallbackText ?? dictionaries[language].defaultFallback;
  if (!state) return fallbackText ? <FallbackText text={fallbackText} /> : null;

  return (
    <LanguageContext.Provider value={language}>
    <ThemeNameContext.Provider value={colorScheme ?? null}>
      <RendererContext.Provider value={value}>
        <ComponentsContext.Provider value={state.components}>
          <DataModelContext.Provider value={state.dataModel}>
            <SurfaceBoundary fallbackText={text}>
              <View accessibilityLabel={dictionaries[language].surfaceLabel} style={{ alignSelf: 'stretch' }}>
                {state.root === null ? <Skeleton c={{ id: '__loading', component: 'Skeleton', lines: 2 }} depth={0} /> : <RenderNode id={ROOT_COMPONENT_ID} depth={0} />}
              </View>
            </SurfaceBoundary>
          </DataModelContext.Provider>
        </ComponentsContext.Provider>
      </RendererContext.Provider>
    </ThemeNameContext.Provider>
    </LanguageContext.Provider>
  );
});
