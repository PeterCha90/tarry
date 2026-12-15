import { useMemo, useSyncExternalStore } from 'react';
import type { SurfaceStore } from '@tarry/a2ui';
import { DepthContext, EnvContext, ScopeContext, SurfaceContext, type ActionHandler, type RenderEnv } from './env.js';
import { DEFAULT_LANGUAGE, LanguageContext, type Language } from './i18n.js';
import { Node } from './node.js';
import type { TarryDataProvider } from './provider.js';
import { themeVars, useResolvedTheme, type ThemeSetting } from './theme.js';

export interface A2uiSurfaceProps {
  store: SurfaceStore;
  surfaceId: string;
  /** Live Tarry data for TodoCard, EventCard, ... Without it those components show a short notice. */
  provider?: TarryDataProvider;
  /**
   * Called for every action a component raises (button click, todo toggle, confirm, ...).
   * `event.classification.target` says whether the app should handle it (`local`) or send it to the
   * agent (`agent`, with a ready `agentPayload`). Nothing is executed by the renderer itself.
   */
  onAction?: ActionHandler;
  /** Receives the `File` objects picked in a `FileInput` (the data model only gets file metadata). */
  onFiles?: (surfaceId: string, bind: string, files: File[]) => void;
  /** Seals what the user types in IdentityRequest / CaptchaRequest. Without it those cards cannot send. */
  sealSecret?: (value: unknown) => Promise<string>;
  /** `system` (default) follows `prefers-color-scheme`. */
  theme?: ThemeSetting;
  className?: string;
  /** Language of every built-in label, date and number format. Agent-provided text is never translated. */
  language?: Language;
}

/**
 * Renders one A2UI surface from a `SurfaceStore`. Re-renders when the store changes (component
 * updates and data model updates). Renders nothing until the surface has a `root` component.
 */
export function A2uiSurface({ store, surfaceId, provider, onAction, onFiles, sealSecret, theme = 'system', className, language = DEFAULT_LANGUAGE }: A2uiSurfaceProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const resolved = useResolvedTheme(theme);
  const surface = snapshot.surfaces[surfaceId];
  const env = useMemo<RenderEnv>(
    () => ({ store, surfaceId, provider, onAction, onFiles, sealSecret, theme: resolved }),
    [store, surfaceId, provider, onAction, onFiles, sealSecret, resolved],
  );
  if (!surface || surface.root === null) return null;
  return (
    <LanguageContext.Provider value={language}>
    <EnvContext.Provider value={env}>
      <SurfaceContext.Provider value={surface}>
        <ScopeContext.Provider value={undefined}>
          <DepthContext.Provider value={0}>
            <div
              className={`a2ui-root${className ? ` ${className}` : ''}`}
              data-a2ui-surface={surfaceId}
              data-theme={resolved}
              style={themeVars(resolved)}
            >
              <Node id={surface.root} />
            </div>
          </DepthContext.Provider>
        </ScopeContext.Provider>
      </SurfaceContext.Provider>
    </EnvContext.Provider>
    </LanguageContext.Provider>
  );
}
