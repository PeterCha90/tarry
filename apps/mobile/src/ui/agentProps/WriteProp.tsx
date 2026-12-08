import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';
import { INK, PAPER, PAPER_EDGE, WRITE_LINE_MS, WRITE_RETURN_MS, type AgentPropProps } from './shared';

const DOTS = [26, 34, 42, 50, 58];

function Pencil() {
  return (
    <G transform="translate(25 85) rotate(35)">
      <G stroke={PAPER} strokeWidth={2} strokeLinejoin="round" fill={PAPER}>
        <Path d="M0 0 L-3.5 -7 L-3.5 -37 L3.5 -37 L3.5 -7 Z" />
      </G>
      <Path d="M0 0 L-3.5 -7 L3.5 -7 Z" fill="#F2D0A0" />
      <Path d="M0 0 L-1.4 -2.8 L1.4 -2.8 Z" fill={INK} />
      <Rect x={-3.5} y={-30} width={7} height={23} fill="#F5B93B" />
      <Rect x={-3.5} y={-33} width={7} height={3} fill="#C9C4BC" />
      <Rect x={-3.5} y={-37} width={7} height={4} rx={1.5} fill="#F08A8A" />
    </G>
  );
}

/** A notepad with a pencil writing a line across it, then hopping back to start. */
export function WriteProp({ size, reduce }: AgentPropProps) {
  const u = size / 100;
  const p = useSharedValue(reduce ? 0.6 : 0);

  useEffect(() => {
    if (reduce) {
      p.value = 0.6;
      return;
    }
    p.value = withRepeat(withSequence(withTiming(1, { duration: WRITE_LINE_MS, easing: Easing.linear }), withTiming(0, { duration: WRITE_RETURN_MS, easing: Easing.out(Easing.quad) })), -1);
    return () => cancelAnimation(p);
  }, [reduce, p]);

  const inkStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: p.value }] }));
  const pencilStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: p.value * 30 * u }, { translateY: Math.sin(p.value * Math.PI * 6) * 1.2 * u }],
  }));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Rect x={18} y={64} width={46} height={42} rx={4} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={1.5} />
        {DOTS.map((cx) => (
          <Circle key={cx} cx={cx} cy={69} r={1.6} fill={PAPER_EDGE} />
        ))}
        <Line x1={25} y1={77} x2={52} y2={77} stroke="#B9AD99" strokeWidth={2.2} strokeLinecap="round" />
        <Line x1={25} y1={93} x2={57} y2={93} stroke={PAPER_EDGE} strokeWidth={2} strokeLinecap="round" />
      </Svg>
      <Animated.View
        style={[{ position: 'absolute', left: 25 * u, top: 85 * u - 1.1 * u, width: 30 * u, height: 2.2 * u, borderRadius: 1.1 * u, backgroundColor: INK, transformOrigin: 'left center' }, inkStyle]}
      />
      <Animated.View style={[StyleSheet.absoluteFill, pencilStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Pencil />
        </Svg>
      </Animated.View>
    </View>
  );
}
