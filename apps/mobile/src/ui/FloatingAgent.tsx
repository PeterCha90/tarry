import { useEffect, useRef, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { dogArtById } from '@/assets/dogArt';
import { gazeShiftPx, idleGlance, nextBlinkDelay, pupilFrame, type GazeSource, type Point } from '@/lib/agentEyes';
import { useTheme } from '@/theme';

interface Props {
  name: string;
  presetId?: string | null;
  /** Uploaded photo: no eye positions, so it just sways gently */
  imageUrl?: string | null;
  /** Touches elsewhere on the screen; the pupils glance toward the last one */
  gaze?: GazeSource;
  /** Smaller and calmer while the list is scrolled */
  compact?: boolean;
  size?: number;
}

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
 * All motion is Reanimated shared values (UI thread); the timers below only pick the next target.
 */
export function FloatingAgent({ name, presetId, imageUrl, gaze, compact = false, size = 64 }: Props) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const art = dogArtById(presetId);
  const eyes = !imageUrl && art.eyes ? art.eyes : null;

  const bodyRef = useRef<ComponentRef<typeof View>>(null);
  const gx = useSharedValue(0);
  const gy = useSharedValue(0);
  const blink = useSharedValue(1);
  const bob = useSharedValue(0);
  const sway = useSharedValue(0);
  const pop = useSharedValue(1);
  const shrink = useSharedValue(1);

  useEffect(() => {
    shrink.value = withTiming(compact ? 0.78 : 1, { duration: 240 });
  }, [compact, shrink]);

  // idle bob / photo sway (off under reduced motion)
  useEffect(() => {
    if (reduce) {
      bob.value = 0;
      sway.value = 0;
      return;
    }
    bob.value = withRepeat(withSequence(withTiming(-3, { duration: 2100, easing: Easing.inOut(Easing.sin) }), withTiming(0, { duration: 2100, easing: Easing.inOut(Easing.sin) })), -1);
    // the painted dogs keep their head still (the pupils move); only an uploaded photo sways
    if (imageUrl) sway.value = withRepeat(withSequence(withTiming(2.2, { duration: 2800, easing: Easing.inOut(Easing.sin) }), withTiming(-2.2, { duration: 2800, easing: Easing.inOut(Easing.sin) })), -1);
  }, [reduce, imageUrl, bob, sway]);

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
      if (reduce || !origin) return;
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
        gx.value = withTiming(0, { duration: 300 });
        gy.value = withTiming(0, { duration: 300 });
        return;
      }
      if (Date.now() < lookUntil) return;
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

  const outer = useAnimatedStyle(() => ({ opacity: 0.88 + 0.12 * ((shrink.value - 0.78) / 0.22), transform: [{ translateY: bob.value }, { scale: shrink.value * pop.value }] }));
  const photo = useAnimatedStyle(() => ({ transform: [{ rotate: `${sway.value}deg` }] }));

  const ring = 3;
  return (
    <View pointerEvents="box-none" style={styles.wrap}>
    <Animated.View style={outer}>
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
          <Animated.View style={[StyleSheet.absoluteFill, photo]}>
            {imageUrl ? (
              <Image source={{ uri: imageUrl }} style={{ width: size, height: size }} contentFit="cover" />
            ) : (
              <Image source={eyes ? art.baseSource : art.source} style={{ width: size, height: size }} contentFit="cover" />
            )}
          </Animated.View>
          {eyes?.map((eye, i) => (
            <Pupil key={i} frame={pupilFrame(eye, size)} color={art.eyeColor} gx={gx} gy={gy} blink={blink} />
          ))}
        </View>
      </Pressable>
    </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center' },
  ring: { shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 6 },
});
