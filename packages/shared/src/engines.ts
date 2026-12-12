import type { Engine } from './entities.js';

/**
 * Engines Tarry offers to pick. Ollama stays in `EngineSchema` so old messages and rows still
 * parse, but it is not offered: local models are too weak for agent work.
 */
export const OFFERED_ENGINES: readonly Engine[] = ['claude-code', 'codex'];

export function isOfferedEngine(e: string): e is Engine {
  return (OFFERED_ENGINES as readonly string[]).includes(e);
}
