import { OFFERED_ENGINES, type Engine } from '@tarry/shared';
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

/** Engines shown in the picker: only the offered ones (Ollama is hidden). */
export const ALL_ENGINES: readonly Engine[] = OFFERED_ENGINES;

export function engineLabel(engine: string | null | undefined): string {
  if (!engine) return t('engines.none');
  return ENGINE_LABELS[engine as Engine] ?? engine;
}
