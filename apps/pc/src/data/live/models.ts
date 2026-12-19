import type { Engine, ModelCatalogData, ModelSlot, ModelUnavailableNotice } from '@tarry/shared';
import type { ModelsPort, ModelsState } from '../ports';
import { createStore } from '../store';
import type { RuntimeController } from './runtime';

const ENGINES: Engine[] = ['claude-code', 'codex', 'ollama'];
const SLOTS: ModelSlot[] = ['chat', 'wiki', 'light'];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// The runtime is a separate process; drop anything that is not the agreed shape rather than trust it.
function toCatalog(v: unknown): ModelCatalogData | null {
  return isObject(v) ? (v as ModelCatalogData) : null;
}

function toNotice(v: unknown): ModelUnavailableNotice | null {
  if (!isObject(v)) return null;
  const { engine, model, slot } = v;
  if (!ENGINES.includes(engine as Engine) || typeof model !== 'string' || !SLOTS.includes(slot as ModelSlot)) return null;
  return { engine: engine as Engine, model, slot: slot as ModelSlot };
}

const same = (a: ModelUnavailableNotice, b: ModelUnavailableNotice) => a.engine === b.engine && a.model === b.model && a.slot === b.slot;

/** The model catalog and the "this model is gone" notices, fed by status lines and the models_* control commands. */
export function createModelsStore(runtime: Pick<RuntimeController, 'control'>): ModelsPort & { onStatus(line: Record<string, unknown>): void; pull(): Promise<void> } {
  const store = createStore<ModelsState>({ catalog: {}, unavailable: [] });

  function addNotice(n: ModelUnavailableNotice) {
    store.update((s) => (s.unavailable.some((u) => same(u, n)) ? s : { ...s, unavailable: [...s.unavailable, n] }));
  }

  function apply(res: Record<string, unknown>) {
    const catalog = toCatalog(res.engines);
    if (!catalog || !Array.isArray(res.unavailable)) return;
    const unavailable: ModelUnavailableNotice[] = [];
    for (const raw of res.unavailable) {
      const n = toNotice(raw);
      if (n && !unavailable.some((u) => same(u, n))) unavailable.push(n);
    }
    store.set({ catalog, unavailable });
  }

  async function ask(action: 'models_get' | 'models_refresh') {
    apply(await runtime.control({ action }));
  }

  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    onStatus(line) {
      if (line.type === 'models') {
        const catalog = toCatalog(line.engines);
        if (catalog) store.update((s) => ({ ...s, catalog }));
      } else if (line.type === 'error' && line.code === 'model_unavailable') {
        const n = toNotice(line);
        if (n) addNotice(n);
      }
    },
    // Not running yet or an old runtime: keep what we have.
    async pull() {
      await ask('models_get').catch(() => undefined);
    },
    refresh() {
      return ask('models_refresh');
    },
  };
}
