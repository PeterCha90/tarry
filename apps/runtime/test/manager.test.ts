import { describe, expect, it } from 'vitest';
import type { Engine } from '@tarry/shared';
import { EngineManager, slotOf } from '../src/engines/manager.js';
import { EngineError, isModelUnavailable, type AdapterInput, type AdapterResult, type AdapterSink, type EngineAdapter } from '../src/engines/types.js';
import { nullLogger } from '../src/log.js';
import type { UsageKind } from '../src/usage.js';
import { testConfig } from './helpers/config.js';

// An engines patch is turned into a RuntimeConfig through parseConfig, like a saved config file.
const manager = (engines: Record<string, unknown>) => new EngineManager(() => testConfig({ engines }), nullLogger, []);

describe('modelFor', () => {
  it.each<[Record<string, unknown>, Engine, UsageKind, string | undefined]>([
    [{}, 'claude-code', 'wiki', 'sonnet'],
    [{}, 'claude-code', 'summary', 'haiku'],
    [{}, 'claude-code', 'title', 'haiku'],
    [{}, 'claude-code', 'chat', undefined],
    [{ claudeModel: 'opus' }, 'claude-code', 'chat', 'opus'],
    [{ claudeBackgroundModel: 'x' }, 'claude-code', 'wiki', 'x'],
    [{ claudeBackgroundModel: 'x', claudeWikiModel: 'w' }, 'claude-code', 'wiki', 'w'],
    [{ claudeLightModel: 'l' }, 'claude-code', 'bookmark', 'l'],
    [{}, 'codex', 'wiki', undefined],
    [{ codexModel: 'c' }, 'codex', 'chat', 'c'],
    [{ codexModel: 'c' }, 'codex', 'wiki', undefined],
    [{ codexWikiModel: 'cw' }, 'codex', 'wiki', 'cw'],
    [{ codexLightModel: 'cl' }, 'codex', 'other', 'cl'],
  ])('modelFor(%j, %s, %s) = %s', (engines, engine, kind, want) => {
    expect(manager(engines).modelFor(engine, kind)).toBe(want);
  });
});

describe('slotOf', () => {
  it('maps chat and wiki to themselves and every other job to light', () => {
    expect(slotOf('chat')).toBe('chat');
    expect(slotOf('wiki')).toBe('wiki');
    for (const k of ['summary', 'title', 'bookmark', 'other'] as const) expect(slotOf(k)).toBe('light');
  });
});

describe('isModelUnavailable', () => {
  it.each([
    ["There's an issue with the selected model (tarry-no-such-model). It may not exist or you may not have access to it.", true],
    ["The 'tarry-no-such-model' model is not supported when using Codex with a ChatGPT account.", true],
    ['The model `gpt-x` does not exist or you do not have access to it.', true],
    ['model: claude-old-1 is deprecated', true],
    ['unknown model "foo"', true],
    ['The model is overloaded. Please try again later.', false],
    ['Rate limit reached for model gpt-x', false],
    ['invalid api key', false],
    ['No conversation found with session ID abc', false],
  ])('%s -> %s', (m, want) => expect(isModelUnavailable(m)).toBe(want));
});

describe('model fallback', () => {
  const gone = () => new EngineError('The model is gone', 'model_unavailable');
  /** Fake Claude: records every call; `script` decides what each call does. */
  function setup(engines: Record<string, unknown>, script?: (i: AdapterInput, call: number) => AdapterResult | void) {
    const calls: AdapterInput[] = [];
    const adapter: EngineAdapter = {
      name: 'claude-code',
      supportsResume: true,
      detect: async () => ({ engine: 'claude-code', installed: true, available: true }),
      run: async (input: AdapterInput) => {
        calls.push(input);
        const r = script ? script(input, calls.length) : input.defaultModel ? {} : (() => { throw gone(); })();
        return r ?? {};
      },
    };
    const m = new EngineManager(() => testConfig({ engines }), nullLogger, [adapter]);
    const notices: unknown[] = [];
    m.onModelUnavailable = (n) => void notices.push(n);
    return { m, calls, notices };
  }
  const sink: AdapterSink = { appendText() {}, toolStart() {}, toolArgs() {}, toolEnd() {}, toolResult() {}, toolCall() {} };
  const input = (): AdapterInput => ({ prompt: 'hi', systemPrompt: '', cwd: '/tmp', sessionId: 'sess-1', mcp: null, tools: null, signal: new AbortController().signal });

  it('retries once with the engine default when the chosen model is gone', async () => {
    const { m, calls, notices } = setup({ claudeModel: 'gone' });
    const r = await m.run('claude-code', input(), sink);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.defaultModel).toBe(true);
    expect(calls[1]!.sessionId).toBe('sess-1');
    expect(r.modelFallback).toEqual({ model: 'gone', slot: 'chat', first: true });
    expect(notices).toEqual([{ engine: 'claude-code', model: 'gone', slot: 'chat' }]);
  });

  it('notifies once per engine and model', async () => {
    const { m, notices } = setup({ claudeModel: 'gone' });
    await m.run('claude-code', input(), sink);
    const r2 = await m.run('claude-code', input(), sink);
    expect(notices).toHaveLength(1);
    expect(r2.modelFallback?.first).toBe(false);
  });

  it('does not retry when no model was chosen', async () => {
    const { m, calls } = setup({});
    await expect(m.run('claude-code', input(), sink)).rejects.toMatchObject({ code: 'model_unavailable' });
    expect(calls).toHaveLength(1);
  });

  it('rethrows when the default model fails too', async () => {
    const { m, calls } = setup({ claudeModel: 'gone' }, () => { throw gone(); });
    await expect(m.run('claude-code', input(), sink)).rejects.toMatchObject({ code: 'model_unavailable' });
    expect(calls).toHaveLength(2);
  });

  it('oneShot falls back the same way', async () => {
    const { m, calls, notices } = setup({}, (i) => {
      if (!i.defaultModel) throw gone();
    });
    await m.oneShot('claude-code', 'x', { cwd: '/tmp', kind: 'wiki' });
    expect(calls[0]!.model).toBe('sonnet');
    expect(calls[1]!.defaultModel).toBe(true);
    expect(notices).toEqual([{ engine: 'claude-code', model: 'sonnet', slot: 'wiki' }]);
  });

  it('oneShot falls back for a Codex job that ran on the chosen chat model', async () => {
    const calls: AdapterInput[] = [];
    const adapter: EngineAdapter = {
      name: 'codex',
      supportsResume: true,
      detect: async () => ({ engine: 'codex', installed: true, available: true }),
      run: async (input: AdapterInput) => {
        calls.push(input);
        if (!input.defaultModel) throw gone();
        return {};
      },
    };
    const m = new EngineManager(() => testConfig({ engines: { codexModel: 'gone' } }), nullLogger, [adapter]);
    const notices: unknown[] = [];
    m.onModelUnavailable = (n) => void notices.push(n);
    await m.oneShot('codex', 'x', { cwd: '/tmp', kind: 'wiki' });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.model).toBeUndefined();
    expect(calls[1]!.defaultModel).toBe(true);
    expect(notices).toEqual([{ engine: 'codex', model: 'gone', slot: 'wiki' }]);
  });

  it('runs at most three times with a failed resume and a missing model', async () => {
    const { m, calls } = setup({ claudeModel: 'gone' }, (_i, n) => {
      if (n === 1) throw new EngineError('No conversation found', 'resume_failed');
      if (n === 2) throw gone();
    });
    const r = await m.run('claude-code', input(), sink);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.defaultModel).toBe(true);
    expect(r.modelFallback?.model).toBe('gone');
  });

  it('passes an abort through the fallback', async () => {
    const { m } = setup({ claudeModel: 'gone' }, (i) => {
      if (!i.defaultModel) throw gone();
      throw new EngineError('Stopped', 'aborted');
    });
    await expect(m.run('claude-code', input(), sink)).rejects.toMatchObject({ code: 'aborted' });
  });
});
