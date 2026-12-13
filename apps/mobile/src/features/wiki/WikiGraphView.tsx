import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Path, Text as SvgText } from 'react-native-svg';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { layoutWikiGraph, type WikiEdge, type WikiNode } from '@tarry/shared';
import { sans } from '@tarry/a2ui-native';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, Icon, PressableScale, type IconName } from '@/ui/primitives';
import { shortLabel, placeLabels, type LabelCandidate, clampScale, clampTranslation, degrees, fitTransform, graphKey, hitTest, nodeSetKey, renderScaleFor, MIN_HIT_RADIUS, neighbourSet, nodeRadius, toLocal, zoomAbout, zoomLimits, type HitPoint, type Size } from './graphMath';
import { KIND_ORDER, kindColor, NODE_KIND_LABEL } from './kinds';

const PAD = 40;
/** The picture is drawn at this multiple of its size and shown scaled down, so zooming in stays sharp. */
const LABEL_PX = 11;
/** Up to this many nodes every one is named; bigger graphs name topics and the selection only. */
const LABEL_ALL_MAX = 40;

interface Props {
  nodes: WikiNode[];
  edges: WikiEdge[];
  selectedId: string | null;
  /** Search hits; everything else is dimmed while it is set (and nothing is selected). */
  highlightIds: ReadonlySet<string> | null;
  onSelect: (id: string | null) => void;
}

/**
 * The wiki as a picture: lines for links, a circle for each page. One container holds the whole drawing and the
 * gestures move it through shared values (pan, pinch, tap), so React does not render while a finger is down. A
 * tap is turned into a node on the JS side at the end of the gesture (`hitTest`, 44pt targets).
 */
export function WikiGraphView({ nodes, edges, selectedId, highlightIds, onSelect }: Props) {
  const t = useTheme();
  const tr = useTr();
  const reduced = useReducedMotion();

  // a re-poll that returns the same pages and links must not run the layout again
  const key = graphKey(nodes, edges);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => layoutWikiGraph(nodes, edges), [key]);
  const local = useMemo(() => toLocal(layout, PAD), [layout]);
  const degree = useMemo(() => degrees(edges), [edges]);
  const radius = useCallback((n: WikiNode) => nodeRadius(n.kind, degree.get(n.id) ?? 0), [degree]);
  const hitPoints = useMemo<HitPoint[]>(
    () => nodes.map((n) => ({ id: n.id, x: local.points[n.id]!.x, y: local.points[n.id]!.y, r: radius(n) })),
    [nodes, local, radius],
  );
  const renderScale = renderScaleFor(local.size);

  const [view, setView] = useState<Size | null>(null);
  const fit = useMemo(() => (view ? fitTransform(local.size, view) : null), [local.size, view]);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const sc = useSharedValue(1);
  /** What the gestures need on the UI thread: content and view size and the zoom range. */
  const limits = useSharedValue({ cw: 1, ch: 1, vw: 1, vh: 1, min: 0.1, max: 3 });
  /** Zoom the labels were last sized for (updated when a gesture ends, never while it runs). */
  const [labelZoom, setLabelZoom] = useState(1);

  const moveTo = useCallback(
    (x: number, y: number, scale: number, animate: boolean) => {
      if (animate && !reduced) {
        const cfg = { duration: 220 };
        tx.value = withTiming(x, cfg);
        ty.value = withTiming(y, cfg);
        sc.value = withTiming(scale, cfg);
      } else {
        tx.value = x;
        ty.value = y;
        sc.value = scale;
      }
      setLabelZoom(scale);
    },
    [reduced, sc, tx, ty],
  );

  // the picture is fitted when the set of pages (or the view) changes, never on a plain re-poll: that would undo the user's pan and zoom
  const fitKey = nodeSetKey(nodes);
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (!fit || !view) return;
    const z = zoomLimits(fit.scale);
    limits.value = { cw: local.size.w, ch: local.size.h, vw: view.w, vh: view.h, min: z.min, max: z.max };
    const stamp = `${fitKey}@${Math.round(view.w)}x${Math.round(view.h)}`;
    if (fitted.current === stamp) return;
    fitted.current = stamp;
    moveTo(fit.x, fit.y, fit.scale, false);
  }, [fit, view, local.size, fitKey, limits, moveTo]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setView((v) => (v && Math.abs(v.w - width) < 1 && Math.abs(v.h - height) < 1 ? v : { w: width, h: height }));
  }, []);

  // taps are resolved on the JS side with the transform the worklet read at that moment
  const latest = useRef({ hitPoints, onSelect });
  latest.current = { hitPoints, onSelect };
  const onTap = useCallback((x: number, y: number, ox: number, oy: number, scale: number) => {
    const id = hitTest(latest.current.hitPoints, { x: ox, y: oy, scale }, x, y);
    latest.current.onSelect(id);
  }, []);
  const syncLabels = useCallback((scale: number) => setLabelZoom(scale), []);

  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startS = useSharedValue(1);
  const startFx = useSharedValue(0);
  const startFy = useSharedValue(0);

  const pan = usePanGesture({
    maxPointers: 1,
    onBegin: () => {
      startX.value = tx.value;
      startY.value = ty.value;
    },
    onUpdate: (e) => {
      const l = limits.value;
      const c = clampTranslation(startX.value + e.translationX, startY.value + e.translationY, sc.value, { w: l.cw, h: l.ch }, { w: l.vw, h: l.vh });
      tx.value = c.x;
      ty.value = c.y;
    },
  });
  const pinch = usePinchGesture({
    onActivate: (e) => {
      startS.value = sc.value;
      startX.value = tx.value;
      startY.value = ty.value;
      startFx.value = e.focalX;
      startFy.value = e.focalY;
    },
    onUpdate: (e) => {
      const l = limits.value;
      const next = clampScale(startS.value * e.scale, l.min, l.max);
      const k = next / startS.value;
      // the point that was under the fingers keeps following them
      const c = clampTranslation(e.focalX - (startFx.value - startX.value) * k, e.focalY - (startFy.value - startY.value) * k, next, { w: l.cw, h: l.ch }, { w: l.vw, h: l.vh });
      sc.value = next;
      tx.value = c.x;
      ty.value = c.y;
    },
    onDeactivate: () => {
      scheduleOnRN(syncLabels, sc.value);
    },
  });
  const tap = useTapGesture({
    onActivate: (e) => {
      scheduleOnRN(onTap, e.x, e.y, tx.value, ty.value, sc.value);
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch, tap);

  const containerStyle = useAnimatedStyle(() => ({
    transformOrigin: 'top left',
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: sc.value / renderScale }],
  }));

  const zoomBy = (factor: number) => {
    if (!view) return;
    const l = limits.value;
    const z = zoomAbout({ x: tx.value, y: ty.value, scale: sc.value }, factor, view.w / 2, view.h / 2, l.min, l.max);
    const c = clampTranslation(z.x, z.y, z.scale, { w: l.cw, h: l.ch }, { w: l.vw, h: l.vh });
    moveTo(c.x, c.y, z.scale, true);
  };
  const fitAll = () => {
    if (fit) moveTo(fit.x, fit.y, fit.scale, true);
  };

  // ---- what is drawn ---------------------------------------------------------------------------------------------

  const near = useMemo(() => (selectedId ? neighbourSet(edges, selectedId) : null), [edges, selectedId]);
  const focus = near ?? highlightIds;
  const edgePaths = useMemo(() => {
    const quiet: string[] = [];
    const lit: string[] = [];
    for (const e of edges) {
      const a = local.points[e.from];
      const b = local.points[e.to];
      if (!a || !b) continue;
      const seg = `M${a.x} ${a.y}L${b.x} ${b.y}`;
      if (selectedId && (e.from === selectedId || e.to === selectedId)) lit.push(seg);
      else quiet.push(seg);
    }
    return { quiet: quiet.join(''), lit: lit.join('') };
  }, [edges, local, selectedId]);

  const kindName = (n: WikiNode) => tr(NODE_KIND_LABEL[n.kind]);
  // text keeps one on-screen size: it is sized for the zoom the last gesture ended on
  const fontSize = LABEL_PX / Math.max(labelZoom, 0.05);
  const dimmed = (id: string) => (focus ? !focus.has(id) : false);
  // small graphs may name every node, bigger ones the topics and the selected page's neighbours; of those, only the
  // labels that fit without overlapping are drawn (more appear as the user zooms in)
  const labels = useMemo(() => {
    const cands: LabelCandidate[] = [];
    for (const n of nodes) {
      const off = focus ? !focus.has(n.id) : false;
      const named = nodes.length <= LABEL_ALL_MAX || (n.kind === 'topic' && !off) || !!(near && near.has(n.id));
      if (!named) continue;
      const p = local.points[n.id]!;
      const priority = (n.id === selectedId ? 1e6 : 0) + (near?.has(n.id) ? 1e5 : 0) + (off ? 0 : 1e4) + (n.kind === 'topic' ? 1e3 : 0) + (degree.get(n.id) ?? 0);
      cands.push({ id: n.id, x: p.x, y: p.y, r: radius(n), text: shortLabel(n.title), priority });
    }
    return placeLabels(cands, fontSize, local.size);
  }, [nodes, local, fontSize, focus, near, selectedId, degree, radius]);

  return (
    <View style={{ flex: 1, overflow: 'hidden', backgroundColor: t.colors.surfaceSunken }} onLayout={onLayout} testID="wiki-graph" accessibilityLabel={tr('memory.graphLabel')}>
      {view ? (
        <GestureDetector gesture={gesture}>
          <View style={{ flex: 1 }} collapsable={false}>
            <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: local.size.w * renderScale, height: local.size.h * renderScale }, containerStyle]}>
              <Svg width={local.size.w * renderScale} height={local.size.h * renderScale} viewBox={`0 0 ${local.size.w} ${local.size.h}`}>
                {edgePaths.quiet ? <Path d={edgePaths.quiet} stroke={t.colors.borderStrong} strokeWidth={1} opacity={focus ? 0.25 : 0.8} fill="none" /> : null}
                {edgePaths.lit ? <Path d={edgePaths.lit} stroke={t.colors.primary} strokeWidth={1.6} fill="none" /> : null}
                {nodes.map((n) => {
                  const p = local.points[n.id]!;
                  const r = radius(n);
                  const picked = n.id === selectedId;
                  return (
                    <Circle key={n.id} cx={p.x} cy={p.y} r={r} fill={kindColor(t, n.kind)} opacity={dimmed(n.id) ? 0.25 : 1} stroke={picked ? t.colors.text : t.colors.surface} strokeWidth={picked ? 2.5 : 1} />
                  );
                })}
                {nodes.map((n) => {
                  const at = labels.get(n.id);
                  if (!at) return null;
                  return (
                    <SvgText key={`l-${n.id}`} x={at.x} y={at.y} fontSize={fontSize} fontFamily={sans.medium} fill={t.colors.text} textAnchor="middle" opacity={dimmed(n.id) ? 0.3 : 1}>
                      {shortLabel(n.title)}
                    </SvgText>
                  );
                })}
              </Svg>
              {/* invisible buttons for screen readers: they ride the same container, so they cost nothing per frame */}
              {nodes.map((n) => (
                <NodeAccessible key={n.id} node={n} x={local.points[n.id]!.x * renderScale} y={local.points[n.id]!.y * renderScale} label={tr('memory.nodeLabel', { title: n.title, kind: kindName(n) })} selected={n.id === selectedId} onPress={onSelect} />
              ))}
            </Animated.View>
          </View>
        </GestureDetector>
      ) : null}

      <View pointerEvents="none" testID="wiki-legend" style={{ position: 'absolute', left: t.spacing.md, bottom: t.spacing.md, gap: 4, padding: t.spacing.sm, borderRadius: t.radius.md, backgroundColor: t.colors.surface, borderColor: t.colors.border, borderWidth: 1 }}>
        {KIND_ORDER.map((k) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: kindColor(t, k) }} />
            <AppText variant="caption" tone="muted">
              {tr(NODE_KIND_LABEL[k])}
            </AppText>
          </View>
        ))}
      </View>

      <View pointerEvents="box-none" style={{ position: 'absolute', right: t.spacing.md, top: t.spacing.md, gap: t.spacing.sm }}>
        <ZoomButton icon="add" label={tr('memory.zoomIn')} onPress={() => zoomBy(1.5)} testID="wiki-zoom-in" />
        <ZoomButton icon="remove" label={tr('memory.zoomOut')} onPress={() => zoomBy(1 / 1.5)} testID="wiki-zoom-out" />
        <ZoomButton icon="scan-outline" label={tr('memory.zoomFit')} onPress={fitAll} testID="wiki-zoom-fit" />
      </View>
    </View>
  );
}

const NodeAccessible = memo(function NodeAccessible({ node, x, y, label, selected, onPress }: { node: WikiNode; x: number; y: number; label: string; selected: boolean; onPress: (id: string) => void }) {
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={() => onPress(node.id)}
      pointerEvents="none"
      testID={`wiki-node-${node.id}`}
      style={{ position: 'absolute', left: x - MIN_HIT_RADIUS, top: y - MIN_HIT_RADIUS, width: MIN_HIT_RADIUS * 2, height: MIN_HIT_RADIUS * 2 }}
    />
  );
});

function ZoomButton({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID: string }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      haptics
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: t.radius.full, backgroundColor: t.colors.surface, borderColor: t.colors.border, borderWidth: 1, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={icon} size={22} color={t.colors.text} />
    </PressableScale>
  );
}
