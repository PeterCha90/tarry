import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, interpolate, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { PAPER, type AgentPropProps } from './shared';

/** An open book held up and read: bobs gently while a page flips over the spine every few seconds. */
export function ReadProp({ size, accent, reduce }: AgentPropProps) {
  const u = size / 100;
  const bob = useSharedValue(0);
  const p = useSharedValue(0);

  useEffect(() => {
    if (reduce) return;
    const ease = Easing.inOut(Easing.sin);
    bob.value = withRepeat(withSequence(withTiming(1, { duration: 1900, easing: ease }), withTiming(0, { duration: 1900, easing: ease })), -1);
    p.value = withRepeat(withSequence(withDelay(2500, withTiming(1, { duration: 520, easing: Easing.inOut(Easing.quad) })), withTiming(0, { duration: 0 })), -1);
    return () => {
      cancelAnimation(bob);
      cancelAnimation(p);
    };
  }, [reduce, bob, p]);

  const bookStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -1.5 * u * bob.value }, { rotate: `${-1.5 + 3 * bob.value}deg` }],
  }));
  const pageStyle = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.15, 0.85, 1], [0, 1, 1, 0]),
    transform: [{ translateY: -Math.sin(p.value * Math.PI) * 3 * u }, { scaleX: 1 - 2 * p.value }],
  }));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, bookStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Path d="M10 66 L50 73 L50 104 L6 100 Z" fill={accent} stroke={PAPER} strokeWidth={2.5} strokeLinejoin="round" />
          <Path d="M90 66 L50 73 L50 104 L94 100 Z" fill={accent} stroke={PAPER} strokeWidth={2.5} strokeLinejoin="round" />
          <Path d="M90 66 L50 73 L50 104 L94 100 Z" fill="#000000" fillOpacity={0.12} />
          <Path d="M11 63 L50 70 L89 63" stroke={PAPER} strokeWidth={4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <Line x1={50} y1={73} x2={50} y2={104} stroke="#000000" strokeOpacity={0.25} strokeWidth={1.5} />
          <Circle cx={70} cy={86} r={4} fill={PAPER} fillOpacity={0.85} />
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, pageStyle]}>
          <Svg width={size} height={size} viewBox="0 0 100 100">
            <Path d="M50 70 Q62 58 74 64" stroke={PAPER} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Animated.View>
      </Animated.View>
    </View>
  );
}
