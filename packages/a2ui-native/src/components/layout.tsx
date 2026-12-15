import { memo } from 'react';
import { ScrollView, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { gap as gapTokens, radius, scrollMaxHeight, spacing } from '@tarry/shared/tokens';
import { useUiState } from '../context.js';
import { RenderChild, RenderChildren, RenderNode } from '../node.js';
import { textStyle, themedStyles, toneColors, sans } from '../theme.js';
import type { NodeProps } from '../types.js';
import { IconGlyph, Touch } from '../ui.js';
import { useI18n } from '../i18n.js';

const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' } as const;

const useStyles = themedStyles((t) => ({
  card: {
    backgroundColor: t.colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: t.colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardTitle: textStyle(t, 'h4', { fontFamily: sans.semibold }),
  cardSubtitle: textStyle(t, 'label', { color: t.colors.textMuted }),
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  sectionTitle: textStyle(t, 'h4', { fontFamily: sans.semibold, flexShrink: 1 }),
  divider: { height: 1, backgroundColor: t.colors.border, alignSelf: 'stretch' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dividerLabel: textStyle(t, 'caption', { color: t.colors.textMuted }),
  tabBar: { flexDirection: 'row', gap: spacing.xs, paddingBottom: spacing.sm },
  tab: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.full, minHeight: 36, justifyContent: 'center' },
  tabActive: { backgroundColor: t.colors.primarySubtle },
  tabText: textStyle(t, 'label', { color: t.colors.textMuted, fontFamily: sans.medium }),
  tabTextActive: { color: t.colors.primary, fontFamily: sans.semibold },
  scrollBox: { borderRadius: radius.sm, borderWidth: 1, borderColor: t.colors.border },
}));

export const Column = memo(function Column({ c, depth }: NodeProps<'Column'>) {
  const style: ViewStyle = {
    gap: gapTokens[c.gap ?? 'md'],
    alignItems: ALIGN[c.align ?? 'stretch'],
  };
  return (
    <View style={style}>
      <RenderChildren ids={c.children} depth={depth} />
    </View>
  );
});

export const Row = memo(function Row({ c, depth }: NodeProps<'Row'>) {
  const g = gapTokens[c.gap ?? 'md'];
  const style: ViewStyle = {
    flexDirection: 'row',
    flexWrap: c.wrap ? 'wrap' : 'nowrap',
    gap: g,
    alignItems: ALIGN[c.align ?? 'center'],
  };
  return (
    <View style={style}>
      {c.children.map((id) => (
        // flexShrink lets long text wrap instead of pushing siblings off screen
        <View key={id} style={{ flexShrink: 1, maxWidth: '100%' }}>
          <RenderNode id={id} depth={depth + 1} />
        </View>
      ))}
    </View>
  );
});

/** Mobile grid: at most 2 columns (docs/UI-CATALOG.md section 3). */
export const MAX_GRID_COLUMNS = 2;

export function gridColumnCount(requested: number | undefined): number {
  return Math.min(Math.max(requested ?? 2, 1), MAX_GRID_COLUMNS);
}

export const Grid = memo(function Grid({ c, depth }: NodeProps<'Grid'>) {
  const columns = gridColumnCount(c.columns);
  const half = spacing.sm / 2 + 2;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -half, marginVertical: -half }}>
      {c.children.map((id) => (
        <View key={id} testID={`grid-cell-${id}`} style={{ width: `${100 / columns}%`, padding: half }}>
          <RenderNode id={id} depth={depth + 1} />
        </View>
      ))}
    </View>
  );
});

export const Card = memo(function Card({ c, depth }: NodeProps<'Card'>) {
  const { t, s } = useStyles();
  const tone = c.tone && c.tone !== 'neutral' ? toneColors(t, c.tone) : null;
  return (
    <View
      style={[s.card, tone ? { backgroundColor: tone.bg, borderColor: tone.border } : null]}
      accessible={false}
    >
      {c.title ? (
        <Text style={[s.cardTitle, tone ? { color: tone.fg } : null]} accessibilityRole="header">
          {c.title}
        </Text>
      ) : null}
      {c.subtitle ? <Text style={s.cardSubtitle}>{c.subtitle}</Text> : null}
      <RenderChild id={c.child} depth={depth} />
    </View>
  );
});

export const Section = memo(function Section({ c, depth }: NodeProps<'Section'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const [collapsed, setCollapsed] = useUiState(c.id, 'collapsed', false);
  const collapsible = !!c.collapsible;
  const isCollapsed = collapsible && collapsed;
  return (
    <View style={{ gap: spacing.sm }}>
      {collapsible ? (
        <Touch
          onPress={() => setCollapsed(!collapsed)}
          label={tx.collapsedState(c.title, isCollapsed)}
          style={s.sectionHeader}
        >
          <Text style={s.sectionTitle}>{c.title}</Text>
          <IconGlyph name={isCollapsed ? 'chevron-down' : 'chevron-up'} size={18} color={t.colors.textMuted} />
        </Touch>
      ) : (
        <View style={s.sectionHeader}>
          <Text style={s.sectionTitle} accessibilityRole="header">
            {c.title}
          </Text>
        </View>
      )}
      {isCollapsed ? null : (
        <View style={{ gap: gapTokens.md }}>
          <RenderChildren ids={c.children} depth={depth} />
        </View>
      )}
    </View>
  );
});

export const Divider = memo(function Divider({ c }: NodeProps<'Divider'>) {
  const { s } = useStyles();
  if (!c.label) return <View style={s.divider} accessibilityRole="none" />;
  return (
    <View style={s.dividerRow}>
      <View style={[s.divider, { flex: 1 }]} />
      <Text style={s.dividerLabel}>{c.label}</Text>
      <View style={[s.divider, { flex: 1 }]} />
    </View>
  );
});

export const Tabs = memo(function Tabs({ c, depth }: NodeProps<'Tabs'>) {
  const { s } = useStyles();
  const [selected, setSelected] = useUiState(c.id, 'tab', 0);
  const index = Math.min(Math.max(selected, 0), c.tabs.length - 1);
  const active = c.tabs[index];
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabBar} accessibilityRole="tablist">
        {c.tabs.map((tab, i) => (
          <Touch
            key={`${i}-${tab.label}`}
            role="tab"
            selected={i === index}
            label={tab.label}
            onPress={() => setSelected(i)}
            style={[s.tab, i === index ? s.tabActive : null]}
          >
            <Text style={[s.tabText, i === index ? s.tabTextActive : null]}>{tab.label}</Text>
          </Touch>
        ))}
      </ScrollView>
      {active ? <RenderChild id={active.child} depth={depth} /> : null}
    </View>
  );
});

export const Carousel = memo(function Carousel({ c, depth }: NodeProps<'Carousel'>) {
  const { width } = useWindowDimensions();
  const itemWidth = Math.min(Math.round(width * 0.8), 340);
  const g = gapTokens.md;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={itemWidth + g}
      decelerationRate="fast"
      contentContainerStyle={{ gap: g }}
      nestedScrollEnabled
    >
      {c.children.map((id) => (
        <View key={id} style={{ width: itemWidth }}>
          <RenderNode id={id} depth={depth + 1} />
        </View>
      ))}
    </ScrollView>
  );
});

export const ScrollArea = memo(function ScrollArea({ c, depth }: NodeProps<'ScrollArea'>) {
  const { s } = useStyles();
  return (
    <ScrollView
      style={[s.scrollBox, { maxHeight: scrollMaxHeight[c.maxHeight ?? 'md'] }]}
      nestedScrollEnabled
      contentContainerStyle={{ padding: spacing.sm }}
    >
      <RenderChild id={c.child} depth={depth} />
    </ScrollView>
  );
});
