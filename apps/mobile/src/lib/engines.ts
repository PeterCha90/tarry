import type { Engine } from '@tarry/shared';
import { t } from '@/i18n';

export const ENGINE_LABELS: Record<Engine, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  ollama: 'Ollama',
};

export function engineDescription(engine: Engine): string {
  const key = { 'claude-code': 'engines.claudeCode', codex: 'engines.codex', ollama: 'engines.ollama' } as const;
  return t(key[engine]);
}

export const ALL_ENGINES: Engine[] = ['claude-code', 'codex', 'ollama'];

export function engineLabel(engine: string | null | undefined): string {
  if (!engine) return t('engines.none');
  return ENGINE_LABELS[engine as Engine] ?? engine;
}
