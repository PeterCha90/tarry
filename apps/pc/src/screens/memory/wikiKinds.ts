import type { WikiNode, WikiNodeKind } from '@tarry/shared';
import type { IconName } from '../../components/Icon';

/** Colours come from the app's theme tokens, so the graph follows light and dark. */
export const KIND_META: Record<WikiNodeKind, { color: string; icon: IconName }> = {
  topic: { color: 'var(--c-primary)', icon: 'sparkle' },
  memo: { color: 'var(--tone-info-fg)', icon: 'memory' },
  journal: { color: 'var(--tone-warning-fg)', icon: 'calendar' },
  file: { color: 'var(--tone-success-fg)', icon: 'file' },
  chat: { color: 'var(--c-text-muted)', icon: 'chat' },
};

export const KIND_ORDER: WikiNodeKind[] = ['topic', 'memo', 'journal', 'file', 'chat'];

/** What 잊기 means for this page, as a message key. */
export const forgetBodyKey = (kind: WikiNodeKind) =>
  kind === 'chat' ? 'wiki.forgetBody_chat' : kind === 'topic' ? 'wiki.forgetBody_topic' : 'wiki.forgetBody_source';

export function adjacency(nodes: WikiNode[], edges: { from: string; to: string }[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>(nodes.map((n) => [n.id, new Set<string>()]));
  for (const e of edges) {
    adj.get(e.from)?.add(e.to);
    adj.get(e.to)?.add(e.from);
  }
  return adj;
}
