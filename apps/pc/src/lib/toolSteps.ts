/** Grouping logic for the "작업 내역" accordion under an agent message. Pure, so it is unit-tested. */
import type { ChatMessage, ToolCallSummary } from '../data/ports';
import { t } from '../i18n';

export interface ToolStepsView {
  total: number;
  errors: number;
  /** "작업 내역 3개" or "작업 내역 3개 · 오류 1개" */
  label: string;
  /** Summary of the step that is running now, else the last one (for the live line while working) */
  latest: string | null;
  /** live: one quiet line while working with no text yet; accordion: collapsed list under the answer */
  mode: 'none' | 'live' | 'accordion';
  /** Accordion starts expanded: nothing else to read (no answer text) and a step failed */
  defaultOpen: boolean;
}

export function toolStepsView(m: Pick<ChatMessage, 'toolCalls' | 'content' | 'status'>): ToolStepsView {
  const calls: ToolCallSummary[] = m.toolCalls ?? [];
  const total = calls.length;
  const errors = calls.filter((c) => c.status === 'error').length;
  const running = [...calls].reverse().find((c) => c.status === 'running');
  const latest = (running ?? calls[calls.length - 1])?.summary ?? null;
  const hasText = m.content.trim().length > 0;
  const finished = m.status !== 'streaming';
  const label = errors ? t('toolSteps.labelWithErrors', { count: total, errors }) : t('toolSteps.label', { count: total });
  const mode = total === 0 ? 'none' : hasText || finished ? 'accordion' : 'live';
  return { total, errors, label, latest, mode, defaultOpen: mode === 'accordion' && !hasText && errors > 0 };
}

/** The step to show while working: the latest running one, else the latest one. */
export function latestStep(calls: ToolCallSummary[]): ToolCallSummary | null {
  for (let i = calls.length - 1; i >= 0; i--) if (calls[i]!.status === 'running') return calls[i]!;
  return calls.length > 0 ? calls[calls.length - 1]! : null;
}
