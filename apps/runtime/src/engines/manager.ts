import { mkdir } from 'node:fs/promises';
import type { Engine, ModelSlot, ModelUnavailableNotice } from '@tarry/shared';
import type { RuntimeConfig } from '../config.js';
import { errMessage, type Logger } from '../log.js';
import { ClaudeAdapter } from './claude.js';
import { CodexAdapter } from './codex.js';
import { composePrompt, historyBlock } from './prompt.js';
import {
  EngineError,
  type AdapterInput,
  type AdapterResult,
  type AdapterSink,
  type EngineAdapter,
  type EngineInfo,
} from './types.js';
import { rt } from '../i18n.js';
import type { Language } from '@tarry/shared';
import type { UsageKind, UsageRun } from '../usage.js';

/** Which model slot a kind of run uses: wiki sorting has its own, the other background jobs share one. */
export function slotOf(kind: UsageKind): ModelSlot {
  return kind === 'chat' || kind === 'wiki' ? kind : 'light';
}

export class EngineManager {
  private readonly adapters: Map<Engine, EngineAdapter>;
  private infos = new Map<Engine, EngineInfo>();
  private currentEngine: Engine | null = null;
  /** Told about every finished run, for the usage log. */
  onUsage: ((run: UsageRun) => void) | null = null;
  /** Told once per engine and model when a gone model made a run fall back to the default. */
  onModelUnavailable: ((n: ModelUnavailableNotice) => void) | null = null;
  private readonly reportedGone = new Set<string>();

  constructor(
    private readonly getConfig: () => RuntimeConfig,
    private readonly log: Logger,
    adapters?: EngineAdapter[],
  ) {
    // Ollama is not offered (see OFFERED_ENGINES): its adapter is left out, so it is never detected or run
    const list = adapters ?? [new ClaudeAdapter(getConfig), new CodexAdapter(getConfig, log)];
    this.adapters = new Map(list.map((a) => [a.name, a]));
  }

  /** (Re-)detect installed engines. Keeps the current engine when it is still available. */
  async detect(): Promise<EngineInfo[]> {
    const infos = await Promise.all(
      [...this.adapters.values()].map((a) =>
        a.detect().catch((e): EngineInfo => {
          this.log.warn('engine detection failed', { engine: a.name, error: errMessage(e) });
          return { engine: a.name, installed: false, available: false, reason: 'not_installed' };
        }),
      ),
    );
    this.infos = new Map(infos.map((i) => [i.engine, i]));
    if (!this.currentEngine || !this.isAvailable(this.currentEngine)) {
      const pref = this.getConfig().engines.defaultEngine;
      this.currentEngine = pref && this.isAvailable(pref) ? pref : (this.available()[0] ?? null);
    }
    return infos;
  }

  list(): EngineInfo[] {
    return [...this.infos.values()];
  }
  available(): Engine[] {
    return [...this.infos.values()].filter((i) => i.available).map((i) => i.engine);
  }
  isAvailable(e: Engine): boolean {
    return this.infos.get(e)?.available === true;
  }
  get current(): Engine | null {
    return this.currentEngine;
  }
  /** Returns false when the engine is not available. */
  setCurrent(e: Engine): boolean {
    if (!this.isAvailable(e)) return false;
    this.currentEngine = e;
    return true;
  }
  adapter(e: Engine): EngineAdapter {
    const a = this.adapters.get(e);
    if (!a) throw new EngineError(rt(undefined, 'unknownEngine', { engine: e }), 'unavailable');
    return a;
  }

  /**
   * Run one turn. Session continuation: engines that resume (claude/codex) continue by id; when there is
   * no session, or resuming fails, the recent history is replayed inside the prompt instead (Ollama always
   * gets the history as chat messages).
   */
  async run(engine: Engine, input: AdapterInput, sink: AdapterSink, kind: UsageKind = 'chat'): Promise<AdapterResult> {
    const a = this.adapter(engine);
    // chat: the adapter applies the configured model itself; other kinds get theirs here
    const own = input.model ?? this.modelFor(engine, kind);
    const model = own ?? this.chatFallbackModel(engine);
    let sessionId = input.sessionId;
    const attempt = async (extra: Partial<AdapterInput>): Promise<AdapterResult> => {
      const go = () => a.run(this.prepare(a, { ...input, ...(kind !== 'chat' && own ? { model: own } : {}), sessionId, ...extra }), sink);
      try {
        return await go();
      } catch (e) {
        if (e instanceof EngineError && e.code === 'resume_failed') {
          this.log.warn('session resume failed; replaying history', { engine });
          sessionId = null;
          return go();
        }
        throw e;
      }
    };
    return this.used(engine, kind, await this.withModelFallback(engine, kind, model, attempt));
  }

  /**
   * Runs `exec`; when the chosen model no longer exists, repeats once on the engine's default model.
   * Callers only get a fallback when a model was chosen: with none, the default already ran.
   */
  private async withModelFallback(
    engine: Engine,
    kind: UsageKind,
    model: string | undefined,
    exec: (extra: Partial<AdapterInput>) => Promise<AdapterResult>,
  ): Promise<AdapterResult> {
    try {
      return await exec({});
    } catch (e) {
      if (!model || !(e instanceof EngineError) || e.code !== 'model_unavailable') throw e;
      const slot = slotOf(kind);
      this.log.warn('model unavailable; retrying on the default model', { engine, model, slot });
      const r = await exec({ defaultModel: true });
      const key = `${engine}\n${model}`;
      const first = !this.reportedGone.has(key);
      if (first) {
        this.reportedGone.add(key);
        try {
          this.onModelUnavailable?.({ engine, model, slot });
        } catch (err) {
          this.log.warn('model notice hook failed', { error: errMessage(err) });
        }
      }
      return { ...r, modelFallback: { model, slot, first } };
    }
  }

  /**
   * Background jobs are short, frequent and need no deep reasoning, so they do not run on the chat model.
   * Claude: wiki sorting gets the middle model, the rest the smallest. Codex: undefined means the chat model.
   */
  modelFor(engine: Engine, kind: UsageKind): string | undefined {
    const e = this.getConfig().engines;
    const slot = slotOf(kind);
    if (engine === 'claude-code') {
      if (slot === 'chat') return e.claudeModel;
      if (slot === 'wiki') return e.claudeWikiModel ?? e.claudeBackgroundModel ?? 'sonnet';
      return e.claudeLightModel ?? e.claudeBackgroundModel ?? 'haiku';
    }
    if (engine === 'codex') {
      if (slot === 'chat') return e.codexModel;
      return slot === 'wiki' ? e.codexWikiModel : e.codexLightModel;
    }
    return undefined;
  }

  /** Codex background jobs without their own model run on the chat model: that is a chosen model too. */
  private chatFallbackModel(engine: Engine): string | undefined {
    return engine === 'codex' ? this.getConfig().engines.codexModel : undefined;
  }

  private used(engine: Engine, kind: UsageKind, r: AdapterResult): AdapterResult {
    try {
      this.onUsage?.({ engine, kind, usage: r.usage, ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}), ...(r.sessionId ? { sessionId: r.sessionId } : {}) });
    } catch (e) {
      this.log.warn('usage hook failed', { error: errMessage(e) });
    }
    return r;
  }

  private prepare(a: EngineAdapter, input: AdapterInput): AdapterInput {
    if (a.name === 'ollama') return { ...input, sessionId: null };
    if (a.supportsResume && input.sessionId) return { ...input, history: undefined };
    const h = input.history?.length ? historyBlock(input.history, input.lang) : '';
    return { ...input, history: undefined, prompt: composePrompt({ history: h, user: input.prompt }) };
  }

  /** Tool-less single completion (bookmark categorisation etc.). Returns the full answer text. */
  async oneShot(engine: Engine, prompt: string, opts: { cwd: string; signal?: AbortSignal; timeoutMs?: number; lang?: Language; kind?: UsageKind }): Promise<string> {
    await mkdir(opts.cwd, { recursive: true });
    let text = '';
    const sink: AdapterSink = {
      appendText: (d) => void (text += d),
      toolStart() {},
      toolArgs() {},
      toolEnd() {},
      toolResult() {},
      toolCall() {},
    };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? 60_000);
    const onAbort = () => ac.abort();
    const own = this.modelFor(engine, opts.kind ?? 'other');
    const model = own ?? this.chatFallbackModel(engine);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = this.used(engine, opts.kind ?? 'other', await this.withModelFallback(engine, opts.kind ?? 'other', model, (extra) => {
        text = ''; // a failed first attempt may have streamed something
        return this.adapter(engine).run(
          {
            prompt,
            systemPrompt: rt(opts.lang, 'oneShotSystem'),
            lang: opts.lang,
            cwd: opts.cwd,
            mcp: null,
            tools: null,
            signal: ac.signal,
            bare: true,
            ...(own ? { model: own } : {}),
            ...extra,
          },
          sink,
        );
      }));
      return text || r.finalText || '';
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
}
