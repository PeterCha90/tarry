import type { Engine } from './entities.js';

/** What a model is picked for: the chat, wiki sorting, or the other short background jobs. */
export type ModelSlot = 'chat' | 'wiki' | 'light';

export interface ModelEntry {
  id: string;
  name: string;
  description?: string;
  /** Claude: full id an alias resolves to */
  resolved?: string;
}

export interface EngineModels {
  fetchedAt: string;
  models: ModelEntry[];
}

export type ModelCatalogData = Partial<Record<Engine, EngineModels>>;

/** A saved model the engine no longer offers; shown once so the user can pick another. */
export interface ModelUnavailableNotice {
  engine: Engine;
  model: string;
  slot: ModelSlot;
}
