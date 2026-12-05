import { render } from '@testing-library/react';
import { SurfaceStore, TARRY_CATALOG_ID } from '@tarry/a2ui';
import { vi } from 'vitest';
import { A2uiSurface, type A2uiSurfaceProps } from '../A2uiSurface.js';
import type { ActionHandler } from '../env.js';

export const SID = 's1';

export type Comp = { id: string; component: string } & Record<string, unknown>;

/** Build a store from components (validated by `@tarry/a2ui`, so samples must be valid catalog JSON). */
export function makeStore(components: Comp[], dataModel?: unknown): SurfaceStore {
  const store = new SurfaceStore();
  const messages: unknown[] = [
    { version: 'v0.9.1', createSurface: { surfaceId: SID, catalogId: TARRY_CATALOG_ID } },
    { version: 'v0.9.1', updateComponents: { surfaceId: SID, components } },
  ];
  if (dataModel !== undefined) messages.push({ version: 'v0.9.1', updateDataModel: { surfaceId: SID, path: '/', value: dataModel } });
  const r = store.process(messages);
  if (!r.ok) throw new Error(`invalid test surface: ${JSON.stringify(r.errors)}`);
  return store;
}

/** Store with unvalidated components (to exercise defensive paths). */
export function makeRawStore(components: Comp[]): SurfaceStore {
  const store = new SurfaceStore();
  store.apply([
    { version: 'v0.9.1', createSurface: { surfaceId: SID, catalogId: TARRY_CATALOG_ID } },
    { version: 'v0.9.1', updateComponents: { surfaceId: SID, components } } as never,
  ]);
  return store;
}

export function renderSurface(store: SurfaceStore, props: Partial<A2uiSurfaceProps> = {}) {
  const onAction = vi.fn<ActionHandler>();
  const utils = render(<A2uiSurface store={store} surfaceId={SID} onAction={onAction} theme="light" {...props} />);
  return { ...utils, onAction };
}

/** Render a single root component (plus helper children). */
export function renderComponent(root: Omit<Comp, 'id'>, extra: Comp[] = [], dataModel?: unknown, props: Partial<A2uiSurfaceProps> = {}) {
  const store = makeStore([{ id: 'root', ...root } as Comp, ...extra], dataModel);
  return { store, ...renderSurface(store, props) };
}

export const text = (id: string, t: string): Comp => ({ id, component: 'Text', text: t });
export const agentAction = (name = 'agent.send', context?: Record<string, unknown>) => ({ event: { name, ...(context ? { context } : {}) } });
