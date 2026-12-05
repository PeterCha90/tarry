import type { Engine } from '@tarry/shared';

export const ENGINE_LABEL: Record<Engine, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  ollama: 'Ollama',
};

/** Ollama is local and needs no API key (ARCHITECTURE "Engines"). */
export const ENGINE_NEEDS_KEY: Record<Engine, boolean> = {
  'claude-code': true,
  codex: true,
  ollama: false,
};

export const ENGINE_KEY_HINT: Record<Engine, string> = {
  'claude-code': 'ANTHROPIC_API_KEY (sk-ant-...)',
  codex: 'OPENAI_API_KEY (sk-...)',
  ollama: '',
};
