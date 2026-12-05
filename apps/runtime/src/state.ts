import { INITIAL_SHARED_STATE, type SharedState } from '@tarry/shared';
import { StateEmitter } from './agui/hub.js';
import type { StatusEmitter } from './status.js';

/** Shared state (PRD 4.5): STATE_SNAPSHOT on change epochs, STATE_DELTA for single-field updates. */
export class SharedStateManager {
  private state: SharedState = { ...INITIAL_SHARED_STATE };

  constructor(
    private readonly emitter: StateEmitter,
    private readonly status: StatusEmitter,
  ) {}

  get current(): SharedState {
    return this.state;
  }

  /** Broadcast the whole state (also refreshes late joiners; called on boot and each heartbeat). */
  snapshot(): void {
    this.emitter.snapshot(this.state);
  }

  update(patch: Partial<SharedState>): void {
    const ops: Array<{ op: 'replace'; path: string; value: unknown }> = [];
    const next = { ...this.state };
    for (const k of Object.keys(patch) as Array<keyof SharedState>) {
      const v = patch[k];
      if (v === undefined || JSON.stringify(v) === JSON.stringify(this.state[k])) continue;
      (next as Record<string, unknown>)[k] = v;
      ops.push({ op: 'replace', path: `/${k}`, value: v });
    }
    if (ops.length === 0) return;
    this.state = next;
    this.emitter.delta(ops);
    this.status.emit({ type: 'state', state: this.state });
  }
}
