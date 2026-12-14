import { randomUUID } from 'node:crypto';
import { formatErrorsForLlm, SurfaceStore, TARRY_CATALOG_ID } from '@tarry/a2ui';
import type { RefProvider } from '../agui/hub.js';
import type { ToolResult } from './types.js';
import type { Language } from '@tarry/shared';
import { rt } from '../i18n.js';

/** After this many failed render_ui attempts in one run, UI generation is switched off (GUI-3). */
export const MAX_RENDER_FAILURES = 2;

export interface SurfaceRecord {
  surfaceId: string;
  catalogId: string;
  version: string;
  operations: unknown[];
  dataModel: unknown;
}

export interface SurfaceEmitter {
  surfaceSnapshot(content: { surfaceId: string; operations: unknown[]; dataModel: unknown }, ref?: (event: Record<string, unknown>) => Promise<{ table: string; id: string } | null>): void;
}

/**
 * Per-run A2UI state: validates `render_ui` calls against the Tarry catalog, keeps the
 * retry budget, and accumulates the operations that get persisted into `ui_surfaces`.
 */
export class RenderSession {
  /** Language of the user-visible tool summary; set by the job runner. */
  lang?: Language;
  readonly store = new SurfaceStore();
  private failures = 0;
  private disabled = false;
  private readonly ops = new Map<string, unknown[]>();
  /** Persist a surface (ui_surfaces row) and return its location; set by the job runner. */
  persistRef: ((surfaceId: string, event: Record<string, unknown>) => Promise<{ table: string; id: string } | null>) | null = null;
  /** Operations of every surface of this run, in order (the activity content is cumulative). */
  private readonly allOps: unknown[] = [];

  constructor(private readonly emitter: SurfaceEmitter) {}

  /** True once the retry budget is used up; the answer then stays text-only. */
  get fellBackToText(): boolean {
    return this.disabled;
  }
  get failureCount(): number {
    return this.failures;
  }

  handle(input: unknown): ToolResult {
    return this.apply(input, false);
  }

  /**
   * `secure` surfaces are built by the runtime, not the model: they skip the render_ui switch-off (the secure
   * cards are the only way to collect identity details) and a failure there does not use up the model's budget.
   */
  private apply(input: unknown, secure: boolean): ToolResult {
    if (this.disabled && !secure) {
      return {
        isError: true,
        text: 'UI 렌더링이 이 요청에서는 꺼졌어요. render_ui를 다시 호출하지 말고 텍스트로만 답하세요.',
      };
    }
    const messages = Array.isArray(input) ? input : input === undefined ? [] : [input];
    const res = this.store.process(messages);
    if (!res.ok && secure) {
      return { isError: true, text: formatErrorsForLlm(res.errors.slice(0, 20)) };
    }
    if (!res.ok) {
      this.failures++;
      const list = formatErrorsForLlm(res.errors.slice(0, 20));
      if (this.failures >= MAX_RENDER_FAILURES) {
        this.disabled = true;
        return {
          isError: true,
          text: `A2UI 검증 실패 (${this.failures}회). UI 렌더링을 중단합니다. render_ui를 다시 호출하지 말고 같은 내용을 텍스트로만 답하세요.\n${list}`,
        };
      }
      return {
        isError: true,
        text: `A2UI 검증 실패. 아래 오류를 모두 고쳐서 같은 surface를 render_ui로 다시 보내세요 (남은 시도 ${MAX_RENDER_FAILURES - this.failures}회).\n${list}`,
      };
    }
    const touched = new Set<string>();
    for (const m of messages as Array<Record<string, { surfaceId?: string }>>) {
      for (const k of ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface']) {
        const id = m[k]?.surfaceId;
        if (typeof id === 'string') {
          touched.add(id);
          const list = this.ops.get(id) ?? [];
          list.push(m);
          this.ops.set(id, list);
          this.allOps.push(m);
        }
      }
    }
    // Wire contract: ACTIVITY_SNAPSHOT replaces the activity, so `operations` carries ALL surfaces of the run.
    const last = [...touched].at(-1);
    if (last !== undefined) {
      const content = { surfaceId: last, operations: [...this.allOps], dataModel: this.store.dataModel(last) ?? {} };
      this.emitter.surfaceSnapshot(content, this.persistRef ? (event) => this.persistRef!(last, event) : undefined);
    }
    return { text: rt(this.lang, 'rendered', { ids: [...touched].join(', ') }) };
  }

  /** Surfaces that still exist at the end of the run (deleted ones are dropped). */
  records(): SurfaceRecord[] {
    const out: SurfaceRecord[] = [];
    for (const [surfaceId, operations] of this.ops) {
      const s = this.store.getSurface(surfaceId);
      if (!s) continue;
      out.push({ surfaceId, catalogId: s.catalogId, version: s.version, operations, dataModel: s.dataModel ?? {} });
    }
    return out;
  }

  surfaceIds(): string[] {
    return this.records().map((r) => r.surfaceId);
  }

  /** Build a ConfirmAction surface through the same validated path. */
  confirmSurface(input: { title: string; description: string; risk: 'low' | 'medium' | 'high'; confirm: string; cancel: string }): {
    surfaceId: string;
    result: ToolResult;
  } {
    const surfaceId = `confirm-${randomUUID().slice(0, 8)}`;
    const result = this.handle([
      { version: 'v0.9.1', createSurface: { surfaceId, catalogId: TARRY_CATALOG_ID } },
      {
        version: 'v0.9.1',
        updateComponents: { surfaceId, components: [{ id: 'root', component: 'ConfirmAction', ...input }] },
      },
    ]);
    return { surfaceId, result };
  }

  /** Build an IdentityRequest / CaptchaRequest surface (id `secure-…`) through the same validated path. Request info only, never values. */
  secureSurface(component: { component: 'IdentityRequest' | 'CaptchaRequest' } & Record<string, unknown>): {
    surfaceId: string;
    result: ToolResult;
  } {
    const surfaceId = `secure-${randomUUID().slice(0, 8)}`;
    const result = this.apply([
      { version: 'v0.9.1', createSurface: { surfaceId, catalogId: TARRY_CATALOG_ID } },
      { version: 'v0.9.1', updateComponents: { surfaceId, components: [{ id: 'root', ...component }] } },
    ], true);
    return { surfaceId, result };
  }
}

export type ConfirmDecision = 'approved' | 'rejected' | 'timeout' | 'aborted';

/**
 * GUI-9: confirm_action blocks the engine until the user's `confirm.approve` / `confirm.reject`
 * action job arrives for that surface (or the wait times out, which counts as "not approved").
 */
export class ConfirmBroker {
  private readonly pending = new Map<string, (d: ConfirmDecision) => void>();

  has(surfaceId: string): boolean {
    return this.pending.has(surfaceId);
  }

  get size(): number {
    return this.pending.size;
  }

  wait(surfaceId: string, timeoutMs: number, signal?: AbortSignal): Promise<ConfirmDecision> {
    return new Promise<ConfirmDecision>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (d: ConfirmDecision) => {
        if (!this.pending.delete(surfaceId)) return;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(d);
      };
      const onAbort = () => finish('aborted');
      this.pending.set(surfaceId, finish);
      timer = setTimeout(() => finish('timeout'), timeoutMs);
      if (signal?.aborted) finish('aborted');
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Returns true when a waiting confirm_action consumed the decision. */
  resolve(surfaceId: string, approved: boolean): boolean {
    const fn = this.pending.get(surfaceId);
    if (!fn) return false;
    fn(approved ? 'approved' : 'rejected');
    return true;
  }

  abortAll(): void {
    for (const fn of [...this.pending.values()]) fn('aborted');
  }
}
