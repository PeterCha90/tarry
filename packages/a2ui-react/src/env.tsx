import { createContext, useCallback, useContext, useState } from 'react';
import {
  buildAgentActionPayload,
  classifyAction,
  isBinding,
  resolveActionContext,
  resolveDyn,
  resolvePointer,
  type Action,
  type ActionClassification,
  type AgentActionPayload,
  type SurfaceState,
  type SurfaceStore,
} from '@tarry/a2ui';
import type { ThemeName } from '@tarry/shared/tokens';
import type { TarryDataProvider } from './provider.js';

/** Everything an action handler needs to know about the event. */
export interface ActionEvent {
  surfaceId: string;
  /** Component that raised the action. */
  componentId: string;
  /** `local`: the app handles it (works offline). `agent`: becomes an `agent_jobs` row. */
  classification: ActionClassification;
  /** Action context with bindings resolved against the surface data model. */
  context: Record<string, unknown>;
  /** Ready-to-send job payload; present only for agent actions. */
  agentPayload?: AgentActionPayload;
}

/** May return a promise; a rejection means the action did not go through (secure cards then show retry). */
export type ActionHandler = (action: Action, event: ActionEvent) => void | Promise<void>;

export interface RenderEnv {
  store: SurfaceStore;
  surfaceId: string;
  provider: TarryDataProvider | undefined;
  onAction: ActionHandler | undefined;
  /** Receives the real `File` objects chosen in a `FileInput` (the data model only gets metadata). */
  onFiles: ((surfaceId: string, bind: string, files: File[]) => void) | undefined;
  theme: ThemeName;
  /** Seals a typed value (identity, captcha) before it leaves the device. Absent: secure cards cannot send. */
  sealSecret: ((value: unknown) => Promise<string>) | undefined;
}

export const EnvContext = createContext<RenderEnv | null>(null);
export const SurfaceContext = createContext<SurfaceState | null>(null);
/** Current `List` item; relative bindings (`name`, `./name`) resolve against it. */
export const ScopeContext = createContext<unknown>(undefined);
export const DepthContext = createContext(0);
/** Id of the catalog component currently being rendered (set by `Node`). */
export const OwnerContext = createContext('');
/** Set by `Form`: the id of the submit button, whose action is fired by the form's submit event. */
export const FormContext = createContext<{ submitId: string } | null>(null);

export function useEnv(): RenderEnv {
  const env = useContext(EnvContext);
  if (!env) throw new Error('A2UI components must be rendered inside <A2uiSurface>');
  return env;
}

export function useSurface(): SurfaceState {
  const s = useContext(SurfaceContext);
  if (!s) throw new Error('A2UI components must be rendered inside <A2uiSurface>');
  return s;
}

export function useScope(): unknown {
  return useContext(ScopeContext);
}

/** Resolve a `Dyn` value (literal or `{ path }`) against the current data model and list scope. */
export function useDyn<T = unknown>(value: unknown): T | undefined {
  const { dataModel } = useSurface();
  const scope = useScope();
  return resolveDyn<T>(value, dataModel, scope);
}

export function useRows(value: unknown, max = 500): Record<string, unknown>[] {
  const v = useDyn<unknown>(value);
  if (!Array.isArray(v)) return [];
  const rows: Record<string, unknown>[] = [];
  for (const r of v.slice(0, max)) {
    if (typeof r === 'object' && r !== null && !Array.isArray(r)) rows.push(r as Record<string, unknown>);
  }
  return rows;
}

/** Read/write a value in the surface data model (user input bound with `bind`). */
export function useBinding<T = unknown>(path: string): [T | undefined, (next: T | undefined) => void] {
  const env = useEnv();
  const { dataModel } = useSurface();
  const value = resolvePointer(dataModel, path) as T | undefined;
  const set = useCallback((next: T | undefined) => env.store.setData(env.surfaceId, path, next), [env, path]);
  return [value, set];
}

/**
 * State that lives in the data model when `value` is a binding, otherwise in local state
 * (initialised from the literal). Used by `Pagination`.
 */
export function useDynState<T>(value: T | { path: string }): [T | undefined, (next: T) => void] {
  const env = useEnv();
  const { dataModel } = useSurface();
  const scope = useScope();
  const [local, setLocal] = useState<T | undefined>(isBinding(value) ? undefined : (value as T));
  if (isBinding(value)) {
    const path = value.path;
    return [
      resolvePointer(dataModel, path, scope) as T | undefined,
      (next) => {
        if (path.startsWith('/')) env.store.setData(env.surfaceId, path, next);
      },
    ];
  }
  return [local, setLocal];
}

/**
 * Returns a function that raises an A2UI action for `componentId`. It hands back the handler's promise, so a
 * caller may await it; callers that do not await never see an unhandled rejection.
 */
export function useFireAction(componentId?: string): (action: Action) => void | Promise<void> {
  const env = useEnv();
  const owner = useContext(OwnerContext);
  const id = componentId ?? owner;
  const { dataModel } = useSurface();
  const scope = useScope();
  const { onAction, surfaceId } = env;
  return useCallback(
    (action: Action) => {
      if (!onAction) return;
      const classification = classifyAction(action);
      const context = resolveActionContext(action, dataModel, scope);
      const event: ActionEvent = { surfaceId, componentId: id, classification, context };
      if (classification.target === 'agent') {
        event.agentPayload = buildAgentActionPayload(action, surfaceId, dataModel, scope);
      }
      const out = onAction(action, event);
      if (out && typeof out.catch === 'function') out.catch(() => undefined); // marks it handled; awaiting callers still see the rejection
      return out;
    },
    [onAction, surfaceId, id, dataModel, scope],
  );
}
