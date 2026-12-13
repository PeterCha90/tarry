import type { WikiNodeKind, WikiTopicKind } from '@tarry/shared';
import type { Theme } from '@/theme';

/** Topics first, then the sources they gather. */
export const KIND_ORDER: readonly WikiNodeKind[] = ['topic', 'memo', 'journal', 'file', 'chat'];

export const NODE_KIND_LABEL = {
  topic: 'memory.nodeTopic',
  memo: 'memory.nodeMemo',
  journal: 'memory.nodeJournal',
  file: 'memory.nodeFile',
  chat: 'memory.nodeChat',
} as const satisfies Record<WikiNodeKind, string>;

export const TOPIC_KIND_LABEL = {
  person: 'memory.topicPerson',
  place: 'memory.topicPlace',
  org: 'memory.topicOrg',
  project: 'memory.topicProject',
  thing: 'memory.topicThing',
  concept: 'memory.topicConcept',
} as const satisfies Record<WikiTopicKind, string>;

/** Node colour from the theme: the brand colour for topics, tones for the kinds of source. */
export function kindColor(t: Theme, kind: WikiNodeKind): string {
  switch (kind) {
    case 'topic':
      return t.colors.primary;
    case 'memo':
      return t.tones.info.solid;
    case 'journal':
      return t.tones.warning.solid;
    case 'file':
      return t.tones.success.solid;
    case 'chat':
      return t.tones.neutral.solid;
  }
}
