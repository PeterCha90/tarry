import { memo } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { DOG_SPECS, dogShapes, dogSpecById } from '@/assets/dogSpec';

export const DogAvatar = memo(function DogAvatar({ presetId, size = 40 }: { presetId?: string | null; size?: number }) {
  const spec = dogSpecById(presetId) ?? DOG_SPECS[0]!;
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" accessibilityLabel={`${spec.name} 프로필`}>
      {dogShapes(spec).map((s, i) => {
        if (s.kind === 'circle') return <Circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} opacity={s.opacity} />;
        if (s.kind === 'ellipse') {
          return <Ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} fill={s.fill} opacity={s.opacity} rotation={s.rotate} origin={`${s.cx}, ${s.cy}`} />;
        }
        return <Path key={i} d={s.d} fill={s.fill ?? 'none'} stroke={s.stroke} strokeWidth={s.strokeWidth} strokeLinecap="round" strokeLinejoin="round" opacity={s.opacity} />;
      })}
    </Svg>
  );
});

/** The agent's profile picture: uploaded image, else the chosen dog preset. */
export function AgentAvatar({ presetId, imageUrl, size = 40 }: { presetId?: string | null; imageUrl?: string | null; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
      {imageUrl ? <Image source={{ uri: imageUrl }} style={{ width: size, height: size }} contentFit="cover" accessibilityLabel="에이전트 프로필 사진" /> : <DogAvatar presetId={presetId} size={size} />}
    </View>
  );
}
