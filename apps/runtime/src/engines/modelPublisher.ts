import type { Engine, ModelCatalogData, ModelUnavailableNotice } from '@tarry/shared';
import type { Logger } from '../log.js';
import type { StatusEmitter } from '../status.js';
import { MODEL_REFRESH_MS, ModelCatalog, type ModelFetcher } from './modelCatalog.js';

export interface ModelsView {
  engines: ModelCatalogData;
  unavailable: ModelUnavailableNotice[];
}

/** Keeps the model catalog fresh and tells the host about it, so the Runtime only wires it in. */
export class ModelPublisher {
  private readonly catalog: ModelCatalog;
  private readonly notices: ModelUnavailableNotice[] = [];
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<ModelsView> | null = null;

  constructor(
    private readonly o: {
      file: string;
      fetchers: Partial<Record<Engine, ModelFetcher>>;
      isAvailable(e: Engine): boolean;
      log: Logger;
      status: StatusEmitter;
    },
  ) {
    this.catalog = new ModelCatalog({
      file: o.file,
      fetchers: o.fetchers,
      isAvailable: o.isAvailable,
      log: o.log,
      onChange: (engines) => o.status.emit({ type: 'models', engines }),
    });
  }

  /** Show the saved list right away; fetching runs behind it so boot is never delayed. */
  async start(): Promise<void> {
    await this.catalog.load();
    this.o.status.emit({ type: 'models', engines: this.catalog.data });
    void this.catalog.refresh();
    this.timer = setInterval(() => void this.catalog.refresh(), MODEL_REFRESH_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Overlapping calls (one per settings change) share one run, so two fetches never write the same file. */
  refresh(opts: { force?: boolean } = {}): Promise<ModelsView> {
    this.inFlight ??= this.catalog
      .refresh(opts)
      .then(() => this.get())
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  /** The manager reports each gone model once; keep it so a PC window opened later still sees it. */
  notice(n: ModelUnavailableNotice): void {
    this.notices.push(n);
    this.o.status.emit({
      type: 'error',
      code: 'model_unavailable',
      message: `model ${n.model} is no longer available on ${n.engine}`,
      fatal: false,
      engine: n.engine,
      model: n.model,
      slot: n.slot,
    });
  }

  get(): ModelsView {
    return { engines: this.catalog.data, unavailable: [...this.notices] };
  }
}
