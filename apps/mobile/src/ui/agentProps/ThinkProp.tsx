import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Rect } from 'react-native-svg';
import { INK, PAPER, PAPER_EDGE, type AgentPropProps } from './shared';

const DOT_XS = [63, 70, 77];
const DOT_Y = 18.5;
const DOT_R = 2.1;
const PULSE_MS = 320;
const STAGGER_MS = 220;
const CYCLE_MS = 1500;
const DIM = 0.25;

/** A thought bubble above-right of the head whose three dots light up one after another. */
export function ThinkProp({ size, reduce }: AgentPropProps) {
  const u = size / 100;
  const float = useSharedValue(0);
  const d0 = useSharedValue(reduce ? 0.7 : DIM);
  const d1 = useSharedValue(reduce ? 0.7 : DIM);
  const d2 = useSharedValue(reduce ? 0.7 : DIM);

  useEffect(() => {
    if (reduce) return;
    float.value = withRepeat(
      withSequence(
        withTiming(-1.4 * u, { duration: 1700, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 1700, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
    );
    [d0, d1, d2].forEach((dot, i) => {
      const lead = i * STAGGER_MS;
      dot.value = withRepeat(
        withSequence(
          withTiming(DIM, { duration: Math.max(lead, 1) }),
          withTiming(1, { duration: PULSE_MS }),
          withTiming(DIM, { duration: PULSE_MS }),
          withTiming(DIM, { duration: CYCLE_MS - lead - 2 * PULSE_MS }),
        ),
        -1,
      );
    });
    return () => {
      cancelAnimation(float);
      cancelAnimation(d0);
      cancelAnimation(d1);
      cancelAnimation(d2);
    };
  }, [reduce, u, float, d0, d1, d2]);

  const floatStyle = useAnimatedStyle(() => ({ transform: [{ translateY: float.value }] }));
  const s0 = useAnimatedStyle(() => ({ opacity: d0.value }));
  const s1 = useAnimatedStyle(() => ({ opacity: d1.value }));
  const s2 = useAnimatedStyle(() => ({ opacity: d2.value }));
  const dotStyles = [s0, s1, s2];

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, floatStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Circle cx={63} cy={36} r={2.6} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={0.8} />
          <Circle cx={69} cy={29} r={3.8} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={0.8} />
          <Rect x={56} y={10} width={28} height={17} rx={8.5} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={1} />
        </Svg>
        {DOT_XS.map((cx, i) => (
          <Animated.View
            key={cx}
            style={[
              {
                position: 'absolute',
                left: (cx - DOT_R) * u,
                top: (DOT_Y - DOT_R) * u,
                width: DOT_R * 2 * u,
                height: DOT_R * 2 * u,
                borderRadius: DOT_R * u,
                backgroundColor: INK,
              },
              dotStyles[i],
            ]}
          />
        ))}
      </Animated.View>
    </View>
  );
}
