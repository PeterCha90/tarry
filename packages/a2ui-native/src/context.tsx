import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type DependencyList,
} from 'react';
import {
  buildAgentActionPayload,
  classifyAction,
  resolveActionContext,
  resolveDyn,
  resolvePointer,
  type Action,
  type ActionName,
  type SurfaceStore,
  type TarryComponent,
} from '@tarry/a2ui';
import type { ActionContext, ActionHandler, FilePicker, TarryDataProvider } from './types.js';

// ---------------------------------------------------------------------------
// Local UI state (collapsed sections, confirm decisions...). Kept outside React so it
// survives FlatList recycling / remounts for as long as the SurfaceStore lives.
// ---------------------------------------------------------------------------

export class UiState {
  private values = new Map<string, unknown>();
  private listeners = new Set<() => void>();

  get = <T,>(key: string): T | undefined => this.values.get(key) as T | undefined;
  has = (key: string): boolean => this.values.has(key);

  set(key: string, value: unknown): void {
    if (Object.is(this.values.get(key), value)) return;
    this.values.set(key, value);
    for (const l of [...this.listeners]) l();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

const uiStates = new WeakMap<object, Map<string, UiState>>();

export function uiStateFor(store: object, surfaceId: string): UiState {
  let perStore = uiStates.get(store);
  if (!perStore) {
    perStore = new Map();
    uiStates.set(store, perStore);
  }
  let s = perStore.get(surfaceId);
  if (!s) {
    s = new UiState();
    perStore.set(surfaceId, s);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

export interface RendererValue {
  store: SurfaceStore;
  surfaceId: string;
  provider: TarryDataProvider | undefined;
  pickFile: FilePicker | undefined;
  /** Seals what the user typed into a secure card (IdentityRequest, CaptchaRequest); undefined when the host cannot. */
  sealSecret: ((value: unknown) => Promise<string>) | undefined;
  uiState: UiState;
  /** Stable. Resolves bindings, classifies and forwards to the host `onAction`. */
  runAction(action: Action, componentId: string, scope?: unknown): void | Promise<void>;
}

export const RendererContext = createContext<RendererValue | null>(null);
/** `updateComponents` result of the surface: changes only when components change. */
export const ComponentsContext = createContext<Readonly<Record<string, TarryComponent>>>({});
/** Surface data model: changes on every input / data update. */
export const DataModelContext = createContext<unknown>(undefined);
/** Current List item (relative bindings) plus a key that is unique per repeated instance. */
export interface Scope {
  item: unknown;
  key: string;
}
export const ScopeContext = createContext<Scope>({ item: undefined, key: '' });

export function useRenderer(): RendererValue {
  const v = useContext(RendererContext);
  if (!v) throw new Error('A2UI native components must be rendered inside <A2uiSurface>');
  return v;
}

export function useDataModel(): unknown {
  return useContext(DataModelContext);
}

/** Resolve a Dyn value against the data model and the current List item. */
export function useDyn<T = unknown>(value: unknown): T | undefined {
  const dm = useContext(DataModelContext);
  const scope = useContext(ScopeContext);
  return resolveDyn<T>(value, dm, scope.item);
}

/** Two-way binding for an input (`bind` is an absolute JSON pointer). */
export function useBind<T = unknown>(path: string): [T | undefined, (value: T | undefined) => void] {
  const { store, surfaceId } = useRenderer();
  const dm = useContext(DataModelContext);
  const value = resolvePointer(dm, path) as T | undefined;
  const set = useCallback(
    (v: T | undefined) => {
      store.setData(surfaceId, path, v);
    },
    [store, surfaceId, path],
  );
  return [value, set];
}

/** Local UI state keyed by component (and List item) that survives remounts. */
export function useUiState<T>(componentId: string, name: string, initial: T): [T, (v: T) => void] {
  const { uiState } = useRenderer();
  const scope = useContext(ScopeContext);
  const key = `${componentId}@${scope.key}:${name}`;
  const stored = useSyncExternalStore(
    uiState.subscribe,
    () => uiState.get<T>(key),
    () => uiState.get<T>(key),
  );
  const value = stored === undefined && !uiState.has(key) ? initial : (stored as T);
  const set = useCallback((v: T) => uiState.set(key, v), [uiState, key]);
  return [value, set];
}

/**
 * Returns a function that raises `action` for `componentId`. Bindings in the action context
 * are resolved against the current List item.
 */
export function useAction(componentId: string): (action: Action) => void | Promise<void> {
  const r = useRenderer();
  const scope = useContext(ScopeContext);
  return useCallback((action: Action) => r.runAction(action, componentId, scope.item), [r, componentId, scope.item]);
}

/** Build a catalog action object (used by the Tarry cards, which raise actions on their own). */
export function makeAction(name: ActionName, context?: Record<string, string | number | boolean | null>): Action {
  return { event: context ? { name, context } : { name } };
}

/** Shortcut for the common `open.url` local action. */
export function useOpenUrl(componentId: string): (url: string) => void {
  const run = useAction(componentId);
  return useCallback((url: string) => void run(makeAction('open.url', { url })), [run]);
}

/**
 * Read from the data provider and re-read when it notifies. `read` may return fresh
 * objects every time; it only re-runs on notifications or when `deps` change.
 */
export function useProviderRead<T>(read: (p: TarryDataProvider) => T, deps: DependencyList): T | undefined {
  const { provider } = useRenderer();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!provider) return undefined;
    return provider.subscribe(() => setVersion((v) => v + 1));
  }, [provider]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (provider ? read(provider) : undefined), [provider, version, ...deps]);
}

/** Build the renderer's stable `runAction` for a surface. */
export function createRunAction(
  store: SurfaceStore,
  surfaceId: string,
  getHandler: () => ActionHandler | undefined,
): RendererValue['runAction'] {
  return (action, componentId, scope) => {
    const handler = getHandler();
    if (!handler) return undefined;
    const dataModel = store.dataModel(surfaceId);
    const cls = classifyAction(action);
    const ctx: ActionContext = {
      surfaceId,
      componentId,
      name: action.event.name,
      target: cls.target,
      values: resolveActionContext(action, dataModel, scope),
      dataModel,
      ...(cls.target === 'agent'
        ? { payload: buildAgentActionPayload(action, surfaceId, dataModel, scope) }
        : {}),
    };
    return handler(action, ctx);
  };
}
