import { useEffect, useRef, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { cancelAnimation, Easing, FadeInDown, FadeOut, LinearTransition, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { dogArtById } from '@/assets/dogArt';
import type { AgentActivity } from '@/lib/agentActivity';
import { gazeShiftPx, idleGlance, nextBlinkDelay, pupilFrame, type GazeSource, type Point } from '@/lib/agentEyes';
import { useTheme } from '@/theme';
import { ActivityProp } from './agentProps';
import { GAZE_X, READ_LINE_MS, READ_RETURN_MS, SEARCH_SWEEP_MS, WRITE_LINE_MS, WRITE_RETURN_MS } from './agentProps/shared';
import { AppText } from './primitives';

interface Props {
  name: string;
  presetId?: string | null;
  /** Touches elsewhere on the screen; the pupils glance toward the last one */
  gaze?: GazeSource;
  /** What the agent is doing right now: a matching prop animates in the circle and a short line shows below */
  activity?: AgentActivity | null;
  /** Distance from the top of the parent to the top of the avatar ring */
  top?: number;
  size?: number;
}

/** Ring width around the portrait; the avatar's full height is `size + AGENT_RING * 2`. */
export const AGENT_RING = 3;
export const AGENT_SIZE = 68;

const LOOK_HOLD_MS = 3500;

function Pupil({ frame, color, gx, gy, blink }: { frame: { left: number; top: number; diameter: number }; color: string; gx: { value: number }; gy: { value: number }; blink: { value: number } }) {
  const r = frame.diameter / 2;
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: gx.value * r }, { translateY: gy.value * r }, { scaleY: blink.value }],
  }));
  return (
    <Animated.View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      pointerEvents="none"
      style={[{ position: 'absolute', left: frame.left, top: frame.top, width: frame.diameter, height: frame.diameter, borderRadius: r, backgroundColor: color, shadowColor: color, shadowOpacity: 0.55, shadowRadius: 0.8, shadowOffset: { width: 0, height: 0 } }, style]}
    />
  );
}

/**
 * The agent's face floating at the top centre of the chat. On a phone there is no mouse, so the
 * pupils drift on a slow idle loop and glance toward wherever the user last touched the screen.
 * While the agent works, a prop for the task (magnifier, book, laptop, notepad, thought bubble) animates
 * inside the circle, the pupils follow a script that fits it, and a short status line shows underneath.
 * All motion is Reanimated shared values (UI thread); the timers below only pick the next target.
 */
export function FloatingAgent({ name, presetId, gaze, activity, top = 6, size = AGENT_SIZE }: Props) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const art = dogArtById(presetId);
  const eyes = art.eyes;
  const kind = activity?.kind ?? null;
  // true while a script owns the pupils: idle glances and touch-following wait
  const scripted = useRef(false);

  const bodyRef = useRef<ComponentRef<typeof View>>(null);
  const gx = useSharedValue(0);
  const gy = useSharedValue(0);
  const blink = useSharedValue(1);
  const bob = useSharedValue(0);
  const pop = useSharedValue(1);

  // idle bob (off under reduced motion); the painted dogs keep their head still, the pupils move
  useEffect(() => {
    if (reduce) {
      bob.value = 0;
      return;
    }
    bob.value = withRepeat(withSequence(withTiming(-3, { duration: 2100, easing: Easing.inOut(Easing.sin) }), withTiming(0, { duration: 2100, easing: Easing.inOut(Easing.sin) })), -1);
  }, [reduce, bob]);

  // working: the pupils follow a script that matches the prop (the props read gx to stay in step)
  useEffect(() => {
    scripted.current = kind !== null;
    if (!kind) return;
    const settle = { duration: 260, easing: Easing.out(Easing.quad) };
    const sin = Easing.inOut(Easing.sin);
    const loop = (from: number, to: number, ms: number) =>
      withSequence(withTiming(from, settle), withRepeat(withSequence(withTiming(to, { duration: ms, easing: sin }), withTiming(from, { duration: ms, easing: sin })), -1));
    if (reduce) {
      gx.value = withTiming(0, settle);
      gy.value = withTiming(kind === 'think' ? -0.2 : 0.2, settle);
    } else if (kind === 'think') {
      // up at the thought bubble, drifting
      gy.value = withTiming(-0.32, settle);
      gx.value = loop(0.32, 0.08, 1800);
    } else if (kind === 'search') {
      // following the magnifier from side to side
      gy.value = withTiming(0.22, settle);
      gx.value = loop(-GAZE_X, GAZE_X, SEARCH_SWEEP_MS);
    } else if (kind === 'read') {
      // across a line, then snap back to the start of the next one
      gy.value = withTiming(0.34, settle);
      gx.value = withSequence(
        withTiming(-0.36, settle),
        withRepeat(withSequence(withTiming(0.36, { duration: READ_LINE_MS, easing: Easing.linear }), withTiming(-0.36, { duration: READ_RETURN_MS, easing: Easing.out(Easing.quad) })), -1),
      );
    } else if (kind === 'code') {
      // down at the keys, darting between two spots
      gy.value = withTiming(0.36, settle);
      const dart = { duration: 220, easing: Easing.out(Easing.quad) };
      gx.value = withRepeat(withSequence(withDelay(520, withTiming(-0.26, dart)), withDelay(680, withTiming(0.24, dart)), withDelay(420, withTiming(-0.06, dart))), -1);
    } else {
      // following the pencil along the line it writes
      gy.value = withTiming(0.36, settle);
      gx.value = withSequence(
        withTiming(-0.12, settle),
        withRepeat(withSequence(withTiming(0.36, { duration: WRITE_LINE_MS, easing: Easing.linear }), withTiming(-0.12, { duration: WRITE_RETURN_MS, easing: Easing.out(Easing.quad) })), -1),
      );
    }
    return () => {
      scripted.current = false;
      cancelAnimation(gx);
      cancelAnimation(gy);
      gx.value = withTiming(0, { duration: 300 });
      gy.value = withTiming(0, { duration: 300 });
    };
  }, [kind, reduce, gx, gy]);

  // pupils: idle glances + looking at the last touch + blinking
  useEffect(() => {
    if (!eyes) return;
    let lookUntil = 0;
    let origin: Point | null = null;
    const eyeR = eyes[0].r * size;
    const mid = { fx: (eyes[0].cx + eyes[1].cx) / 2, fy: (eyes[0].cy + eyes[1].cy) / 2 };

    const measure = (then?: () => void) => {
      bodyRef.current?.measureInWindow((x, y, w, h) => {
        if (w > 0) origin = { x: x + w * mid.fx, y: y + h * mid.fy };
        then?.();
      });
    };
    const lookAt = (p: Point) => {
      if (reduce || !origin || scripted.current) return;
      const shift = gazeShiftPx(origin, p, eyeR, 0.45, 120);
      gx.value = withTiming(shift.x / eyeR, { duration: 180 });
      gy.value = withTiming(shift.y / eyeR, { duration: 180 });
      lookUntil = Date.now() + LOOK_HOLD_MS;
    };
    const off = gaze?.subscribe((p) => {
      if (origin) lookAt(p);
      else measure(() => lookAt(p));
    });
    measure();

    const idle = setInterval(() => {
      if (reduce) {
        if (scripted.current) return;
        gx.value = withTiming(0, { duration: 300 });
        gy.value = withTiming(0, { duration: 300 });
        return;
      }
      if (Date.now() < lookUntil || scripted.current) return;
      measure(); // the layout may have moved (keyboard, rotation)
      const g = idleGlance(Math.random(), Math.random());
      gx.value = withTiming(g.x, { duration: 1400, easing: Easing.inOut(Easing.quad) });
      gy.value = withTiming(g.y, { duration: 1400, easing: Easing.inOut(Easing.quad) });
    }, 2600);

    let blinkTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleBlink = () => {
      blinkTimer = setTimeout(() => {
        blink.value = withSequence(withTiming(0.1, { duration: 60 }), withTiming(1, { duration: 60 }));
        scheduleBlink();
      }, nextBlinkDelay(Math.random()));
    };
    if (!reduce) scheduleBlink();

    return () => {
      off?.();
      clearInterval(idle);
      if (blinkTimer) clearTimeout(blinkTimer);
    };
  }, [eyes, size, reduce, gaze, gx, gy, blink]);

  const outer = useAnimatedStyle(() => ({ transform: [{ translateY: bob.value }, { scale: pop.value }] }));

  const ring = AGENT_RING;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top }]}>
    <Animated.View pointerEvents="box-none" style={outer}>
      <Pressable
        accessible
        accessibilityRole="image"
        accessibilityLabel={name}
        onPress={() => {
          pop.value = withSequence(withTiming(1.1, { duration: 110 }), withTiming(1, { duration: 180 }));
        }}
        style={[styles.ring, { padding: ring, borderRadius: (size + ring * 2) / 2, backgroundColor: t.colors.surface, shadowColor: '#2A2622' }]}
      >
        <View ref={bodyRef} collapsable={false} style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: art.bg }}>
          <Image source={eyes ? art.baseSource : art.source} style={{ width: size, height: size }} contentFit="cover" />
          {eyes?.map((eye, i) => (
            <Pupil key={i} frame={pupilFrame(eye, size)} color={art.eyeColor} gx={gx} gy={gy} blink={blink} />
          ))}
          {kind ? <ActivityProp kind={kind} size={size} accent={t.colors.primary} reduce={reduce} gx={gx} /> : null}
        </View>
      </Pressable>
    </Animated.View>
    {activity ? (
      <Animated.View
        testID="agent-status"
        accessibilityLiveRegion="polite"
        entering={FadeInDown.duration(200)}
        exiting={FadeOut.duration(140)}
        layout={LinearTransition.duration(160)}
        style={[styles.pill, { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: t.radius.full, shadowColor: '#2A2622' }]}
      >
        <ActivityIndicator testID="agent-status-spinner" size="small" color={t.colors.primary} style={styles.spinner} />
        <AppText variant="caption" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
          {activity.label}
        </AppText>
      </Animated.View>
    ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  // tucked up over the bottom edge of the circle, like a name tag
  // the small system spinner is 20pt: scaled down to sit in front of the caption
  spinner: { width: 12, height: 12, transform: [{ scale: 0.6 }] },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -10, paddingHorizontal: 11, paddingVertical: 4, borderWidth: StyleSheet.hairlineWidth, maxWidth: '70%', shadowOpacity: 0.1, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  ring: { shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 6 },
});
