import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { GAZE_X, INK, PAPER, WOOD, type AgentPropProps } from './shared';

/** A magnifying glass held in front of the dog's lower face, sweeping in step with its eyes. */
export function SearchProp({ size, gx }: AgentPropProps) {
  const u = size / 100;

  const style = useAnimatedStyle(() => {
    const x = Math.max(-1, Math.min(1, gx.value / GAZE_X));
    return {
      transform: [{ translateX: x * 19 * u }, { translateY: -(1 - x * x) * 5 * u }, { rotate: `${x * 8}deg` }],
    };
  });

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, style]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Circle cx={50} cy={62} r={17} stroke={PAPER} strokeWidth={9} fill="none" />
          <Line x1={62.5} y1={74.5} x2={76} y2={88} stroke={PAPER} strokeWidth={11} strokeLinecap="round" />
          <Circle cx={50} cy={62} r={17} fill="#FFFFFF" fillOpacity={0.28} />
          <Circle cx={50} cy={62} r={17} stroke={INK} strokeWidth={5} fill="none" />
          <Line x1={62.5} y1={74.5} x2={76} y2={88} stroke={WOOD} strokeWidth={7} strokeLinecap="round" />
          <Path d="M40 55 A 12 12 0 0 1 47 49" stroke="#FFFFFF" strokeWidth={2.5} strokeOpacity={0.9} strokeLinecap="round" fill="none" />
        </Svg>
      </Animated.View>
    </View>
  );
}
