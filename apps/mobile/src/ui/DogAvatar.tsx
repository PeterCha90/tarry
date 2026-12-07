import { memo } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { dogArtById } from '@/assets/dogArt';

/** One of the painted presets (dog-01 .. dog-10), drawn as a square picture. */
export const DogAvatar = memo(function DogAvatar({ presetId, size = 40 }: { presetId?: string | null; size?: number }) {
  const art = dogArtById(presetId);
  return <Image source={art.source} style={{ width: size, height: size, backgroundColor: art.bg }} contentFit="cover" accessibilityLabel={`${art.label} 프로필`} />;
});

/** The agent's profile picture: uploaded image, else the chosen dog preset. */
export function AgentAvatar({ presetId, imageUrl, size = 40 }: { presetId?: string | null; imageUrl?: string | null; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
      {imageUrl ? <Image source={{ uri: imageUrl }} style={{ width: size, height: size }} contentFit="cover" accessibilityLabel="에이전트 프로필 사진" /> : <DogAvatar presetId={presetId} size={size} />}
    </View>
  );
}
