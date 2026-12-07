import type { ChatMessage, ToolCallSummary } from '@/data/ports';
import { t } from '@/i18n';

export interface WorkStepsView {
  /** 'live' = quiet "working" line (no answer text yet); 'accordion' = collapsed row under the answer */
  mode: 'none' | 'live' | 'accordion';
  total: number;
  errors: number;
  /** "작업 내역 N개" (+ " · 오류 M개") */
  label: string;
  /** "작업 중이에요 · <latest step>" for the live line */
  liveLabel: string;
  defaultOpen: boolean;
}

export function stepsLabel(total: number, errors: number): string {
  return `${t('chat.stepsLabel', { count: total })}${errors > 0 ? t('chat.stepsErrors', { count: errors }) : ''}`;
}

/** The step to show on the live line: the latest running one, else the latest one. */
export function latestStep(calls: ToolCallSummary[]): ToolCallSummary | null {
  for (let i = calls.length - 1; i >= 0; i--) if (calls[i]!.status === 'running') return calls[i]!;
  return calls.length > 0 ? calls[calls.length - 1]! : null;
}

export function describeWorkSteps(message: Pick<ChatMessage, 'toolCalls' | 'content' | 'status'>): WorkStepsView {
  const calls = message.toolCalls;
  const total = calls.length;
  const errors = calls.filter((c) => c.status === 'error').length;
  const latest = latestStep(calls);
  const base = { total, errors, label: stepsLabel(total, errors), liveLabel: latest ? t('chat.workingWith', { step: latest.label }) : t('chat.working') };
  if (total === 0) return { ...base, mode: 'none', defaultOpen: false };
  const hasText = message.content.trim().length > 0;
  const working = message.status === 'streaming' || calls.some((c) => c.status === 'running');
  if (!hasText && working) return { ...base, mode: 'live', defaultOpen: false };
  // finished without any text (failed run): show the row alone, open when a step errored
  return { ...base, mode: 'accordion', defaultOpen: !hasText && errors > 0 };
}
