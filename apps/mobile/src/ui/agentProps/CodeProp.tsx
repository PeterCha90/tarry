import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, interpolate, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { INK, PAPER, type AgentPropProps } from './shared';

const RISE_MS = 1400;

/** A laptop seen from behind with a softly pulsing logo and code brackets drifting up. */
export function CodeProp({ size, accent, reduce }: AgentPropProps) {
  const u = size / 100;
  const glow = useSharedValue(reduce ? 1 : 0.55);
  const left = useSharedValue(0);
  const right = useSharedValue(0);

  useEffect(() => {
    if (reduce) {
      glow.value = 1;
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    glow.value = withRepeat(withSequence(withTiming(1, { duration: 900, easing: ease }), withTiming(0.55, { duration: 900, easing: ease })), -1);
    const rise = withRepeat(withTiming(1, { duration: RISE_MS, easing: Easing.linear }), -1);
    left.value = rise;
    right.value = withDelay(700, withRepeat(withTiming(1, { duration: RISE_MS, easing: Easing.linear }), -1));
    return () => {
      cancelAnimation(glow);
      cancelAnimation(left);
      cancelAnimation(right);
    };
  }, [reduce, glow, left, right]);

  const logoStyle = useAnimatedStyle(() => ({ opacity: glow.value }));
  const leftStyle = useAnimatedStyle(() => ({
    opacity: reduce ? 0 : interpolate(left.value, [0, 0.2, 0.7, 1], [0, 1, 1, 0]),
    transform: [{ translateY: -left.value * 12 * u }],
  }));
  const rightStyle = useAnimatedStyle(() => ({
    opacity: reduce ? 0 : interpolate(right.value, [0, 0.2, 0.7, 1], [0, 1, 1, 0]),
    transform: [{ translateY: -right.value * 12 * u }],
  }));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Rect x={18.5} y={58.5} width={63} height={43} rx={6.5} fill={PAPER} />
        <Rect x={20} y={60} width={60} height={40} rx={5} fill="#3B3A40" />
        <Rect x={12} y={96} width={76} height={8} rx={3} fill="#55535B" stroke={PAPER} strokeWidth={1.5} />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, logoStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Circle cx={50} cy={79} r={4.5} fill={accent} />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, leftStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Path d="M27 50 L21 55 L27 60" stroke={INK} strokeOpacity={0.35} strokeWidth={5.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M27 50 L21 55 L27 60" stroke="#FFFFFF" strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, rightStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Path d="M73 50 L79 55 L73 60" stroke={INK} strokeOpacity={0.35} strokeWidth={5.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M73 50 L79 55 L73 60" stroke="#FFFFFF" strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Animated.View>
    </View>
  );
}
