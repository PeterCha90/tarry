import { View } from 'react-native';
import type { WikiNode } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, PressableScale } from '@/ui/primitives';
import { kindColor, NODE_KIND_LABEL, TOPIC_KIND_LABEL } from './kinds';

/** A colour dot (the graph's colour for the kind), the title, and the kind. At least 48pt tall. */
export function WikiNodeRow({ node, onPress, selected = false, showSummary = false, testID }: { node: WikiNode; onPress: (id: string) => void; selected?: boolean; showSummary?: boolean; testID?: string }) {
  const t = useTheme();
  const tr = useTr();
  const kind = node.kind === 'topic' && node.topicKind ? `${tr(NODE_KIND_LABEL.topic)} · ${tr(TOPIC_KIND_LABEL[node.topicKind])}` : tr(NODE_KIND_LABEL[node.kind]);
  return (
    <PressableScale
      testID={testID ?? `wiki-row-${node.id}`}
      accessibilityRole="button"
      accessibilityLabel={tr('memory.nodeLabel', { title: node.title, kind })}
      accessibilityState={{ selected }}
      onPress={() => onPress(node.id)}
      scaleTo={0.99}
      style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md, borderRadius: t.radius.md, backgroundColor: selected ? t.colors.primarySubtle : 'transparent' }}
    >
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: kindColor(t, node.kind) }} />
      <View style={{ flex: 1 }}>
        <AppText weight="medium" numberOfLines={1}>
          {node.title}
        </AppText>
        {showSummary && node.summary ? (
          <AppText variant="caption" tone="muted" numberOfLines={2}>
            {node.summary}
          </AppText>
        ) : null}
      </View>
      <AppText variant="caption" tone="muted">
        {kind}
      </AppText>
    </PressableScale>
  );
}
