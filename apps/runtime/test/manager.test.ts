import { describe, expect, it } from 'vitest';
import type { Engine } from '@tarry/shared';
import { EngineManager, slotOf } from '../src/engines/manager.js';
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
