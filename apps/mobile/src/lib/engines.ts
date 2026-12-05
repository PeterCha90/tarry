import type { Engine } from '@tarry/shared';

export const ENGINE_LABELS: Record<Engine, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  ollama: 'Ollama',
};

export const ENGINE_DESCRIPTIONS: Record<Engine, string> = {
  'claude-code': 'Anthropic의 코딩 에이전트',
  codex: 'OpenAI의 코딩 에이전트',
  ollama: '내 PC에서 돌아가는 로컬 모델',
};

export const ALL_ENGINES: Engine[] = ['claude-code', 'codex', 'ollama'];

export function engineLabel(engine: string | null | undefined): string {
  if (!engine) return '엔진 없음';
  return ENGINE_LABELS[engine as Engine] ?? engine;
}
