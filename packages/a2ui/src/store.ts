import type { TarryComponent } from './components.js';
import { ROOT_COMPONENT_ID } from './constants.js';
import type { A2uiMessage } from './messages.js';
import { setPointer } from './pointer.js';
import { validateMessages, type ExistingSurfaces, type ValidationError } from './validate.js';

export interface SurfaceState {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly version: string;
  readonly sendDataModel: boolean;
  /** `ROOT_COMPONENT_ID` when a root component exists, else null. */
  readonly root: string | null;
  readonly components: Readonly<Record<string, TarryComponent>>;
  readonly dataModel: unknown;
}

export interface StoreSnapshot {
  /** Surfaces by id. Unchanged surfaces keep object identity between snapshots. */
  readonly surfaces: Readonly<Record<string, SurfaceState>>;
  /** Surface ids in creation order. */
  readonly order: readonly string[];
}

export type ApplyResult = { ok: true } | { ok: false; errors: ValidationError[] };

const EMPTY: StoreSnapshot = Object.freeze({ surfaces: Object.freeze({}), order: Object.freeze([]) });

/**
 * Pure, platform-agnostic surface store. Compatible with React's `useSyncExternalStore`:
 *   useSyncExternalStore(store.subscribe, store.getSnapshot)
 * Snapshots are immutable; every change produces a new snapshot object, and untouched
 * surfaces/components keep their identity.
 */
export class SurfaceStore implements ExistingSurfaces {
  private snapshot: StoreSnapshot = EMPTY;
  private listeners = new Set<() => void>();

  /** Arrow properties so they can be passed straight to useSyncExternalStore. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): StoreSnapshot => this.snapshot;

  getSurface(surfaceId: string): SurfaceState | undefined {
    return this.snapshot.surfaces[surfaceId];
  }

  has(surfaceId: string): boolean {
    return surfaceId in this.snapshot.surfaces;
  }
  components(surfaceId: string): Readonly<Record<string, unknown>> {
    return this.snapshot.surfaces[surfaceId]?.components ?? {};
  }
  dataModel(surfaceId: string): unknown {
    return this.snapshot.surfaces[surfaceId]?.dataModel;
  }

  /**
   * Validate (against this store's current surfaces) and apply raw messages atomically:
   * on failure nothing changes and the errors are returned.
   */
  process(raw: unknown): ApplyResult {
    const v = validateMessages(raw, { existing: this });
    if (!v.ok) return v;
    return this.apply(v.messages);
  }

  /**
   * Apply already-validated messages. Protocol problems (unknown surface, duplicate
   * createSurface) are reported and the offending message is skipped; others still apply.
   */
  apply(messages: readonly A2uiMessage[]): ApplyResult {
    let surfaces: Record<string, SurfaceState> = { ...this.snapshot.surfaces };
    let order = this.snapshot.order;
    const errors: ValidationError[] = [];
    let changed = false;

    messages.forEach((msg, i) => {
      const path = `messages[${i}]`;
      if ('createSurface' in msg) {
        const m = msg.createSurface;
        if (surfaces[m.surfaceId]) {
          errors.push({ path, message: `surface "${m.surfaceId}" already exists` });
          return;
        }
        surfaces[m.surfaceId] = {
          surfaceId: m.surfaceId,
          catalogId: m.catalogId,
          version: msg.version,
          sendDataModel: m.sendDataModel ?? false,
          root: null,
          components: Object.freeze({}),
          dataModel: undefined,
        };
        order = [...order, m.surfaceId];
        changed = true;
      } else if ('updateComponents' in msg) {
        const m = msg.updateComponents;
        const s = surfaces[m.surfaceId];
        if (!s) {
          errors.push({ path, message: `unknown surface "${m.surfaceId}"` });
          return;
        }
        const components = { ...s.components };
        for (const c of m.components) components[c.id] = c;
        surfaces[m.surfaceId] = {
          ...s,
          components: Object.freeze(components),
          root: ROOT_COMPONENT_ID in components ? ROOT_COMPONENT_ID : null,
        };
        changed = true;
      } else if ('updateDataModel' in msg) {
        const m = msg.updateDataModel;
        const s = surfaces[m.surfaceId];
        if (!s) {
          errors.push({ path, message: `unknown surface "${m.surfaceId}"` });
          return;
        }
        surfaces[m.surfaceId] = { ...s, dataModel: setPointer(s.dataModel, m.path ?? '/', m.value) };
        changed = true;
      } else if ('deleteSurface' in msg) {
        const id = msg.deleteSurface.surfaceId;
        if (!surfaces[id]) {
          errors.push({ path, message: `unknown surface "${id}"` });
          return;
        }
        const { [id]: _removed, ...rest } = surfaces;
        surfaces = rest;
        order = order.filter((x) => x !== id);
        changed = true;
      }
    });

    if (changed) this.commit({ surfaces: Object.freeze(surfaces), order: Object.freeze([...order]) });
    return errors.length === 0 ? { ok: true } : { ok: false, errors };
  }

  /** Write a value into a surface data model (user input bound via `bind`). */
  setData(surfaceId: string, path: string, value: unknown): boolean {
    const s = this.snapshot.surfaces[surfaceId];
    if (!s) return false;
    this.commit({
      ...this.snapshot,
      surfaces: { ...this.snapshot.surfaces, [surfaceId]: { ...s, dataModel: setPointer(s.dataModel, path, value) } },
    });
    return true;
  }

  /** Remove everything. */
  reset(): void {
    if (this.snapshot !== EMPTY) this.commit(EMPTY);
  }

  private commit(next: StoreSnapshot): void {
    this.snapshot = Object.freeze(next);
    for (const l of [...this.listeners]) l();
  }
}

/** Build a store from persisted `ui_surfaces.operations` (GUI-12 late join). */
export function storeFromOperations(operations: readonly unknown[]): { store: SurfaceStore; result: ApplyResult } {
  const store = new SurfaceStore();
  return { store, result: store.process(operations) };
}
