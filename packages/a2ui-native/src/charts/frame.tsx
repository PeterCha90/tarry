import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { MAX_CHART_ROWS } from '@tarry/a2ui';
import { chartHeight, radius, spacing } from '@tarry/shared/tokens';
import { useDyn } from '../context.js';
import { textStyle, themedStyles, sans } from '../theme.js';

export type Row = Record<string, unknown>;

const useStyles = themedStyles((t) => ({
  frame: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  title: textStyle(t, 'label', { fontFamily: sans.semibold }),
  readout: textStyle(t, 'caption', { color: t.colors.primary, fontFamily: sans.semibold, minHeight: 16 }),
  summary: textStyle(t, 'caption', { color: t.colors.textMuted }),
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingTop: spacing.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  swatch: { width: 10, height: 10, borderRadius: 2 },
  legendText: textStyle(t, 'caption'),
}));

export interface LegendItem {
  label: string;
  color: string;
  onPress?: () => void;
  active?: boolean;
}

export interface FrameSize {
  width: number;
  height: number;
}

/**
 * Common chart chrome: title, optional readout line, drawing area, legend and the mandatory
 * text summary (GUI-6). The drawing area is announced to screen readers as one image whose
 * label is the summary.
 */
export function ChartFrame({
  title,
  summary,
  heightToken,
  heightPx,
  legend,
  readout,
  children,
  onTap,
}: {
  title: string;
  summary: string;
  heightToken?: 'sm' | 'md' | 'lg' | undefined;
  /** Overrides the token height (horizontal bars and timelines grow with their data). */
  heightPx?: number | undefined;
  legend?: readonly LegendItem[] | undefined;
  readout?: string | undefined;
  children: (size: FrameSize) => ReactNode;
  /** Called with the x offset (within the drawing area) of a tap. */
  onTap?: ((x: number, y: number) => void) | undefined;
}) {
  const { s } = useStyles();
  const [width, setWidth] = useState(280);
  const height = heightPx ?? chartHeight[heightToken ?? 'md'];
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 0) setWidth((prev) => (prev === w ? prev : w));
  }, []);
  const onPress = useCallback((e: GestureResponderEvent) => onTap?.(e.nativeEvent.locationX, e.nativeEvent.locationY), [onTap]);
  return (
    <View style={s.frame}>
      <Text style={s.title} accessibilityRole="header">
        {title}
      </Text>
      {onTap || readout !== undefined ? (
        <Text style={s.readout} accessibilityLiveRegion="polite">
          {readout ?? ' '}
        </Text>
      ) : null}
      <View onLayout={onLayout} style={{ width: '100%', height }}>
        <View accessible accessibilityRole="image" accessibilityLabel={`${title}. ${summary}`} style={{ width, height }}>
          {children({ width, height })}
          {onTap ? (
            <Pressable
              testID="chart-tap"
              onPress={onPress}
              accessibilityElementsHidden
              importantForAccessibility="no"
              style={{ position: 'absolute', left: 0, top: 0, width, height }}
            />
          ) : null}
        </View>
      </View>
      {legend && legend.length > 0 ? (
        <View style={s.legend}>
          {legend.map((l, li) => {
            const body = (
              <View style={[s.legendItem, l.active === false ? { opacity: 0.45 } : null]}>
                <View style={[s.swatch, { backgroundColor: l.color }]} />
                <Text style={s.legendText}>{l.label}</Text>
              </View>
            );
            return l.onPress ? (
              <Pressable key={`${li}-${l.label}`} onPress={l.onPress} accessibilityRole="button" accessibilityLabel={l.label} hitSlop={8}>
                {body}
              </Pressable>
            ) : (
              <View key={`${li}-${l.label}`}>{body}</View>
            );
          })}
        </View>
      ) : null}
      <Text style={s.summary} importantForAccessibility="no">
        {summary}
      </Text>
    </View>
  );
}

function isRecord(v: unknown): v is Row {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Keep object rows only and cap at 500 (GUI-6): bound data may exceed what validation saw. */
export function capRows(raw: unknown): Row[] {
  return Array.isArray(raw) ? raw.filter(isRecord).slice(0, MAX_CHART_ROWS) : [];
}

/** Resolve chart rows (literal or bound). */
export function useRows(data: unknown): Row[] {
  const raw = useDyn<unknown>(data);
  return useMemo(() => capRows(raw), [raw]);
}
