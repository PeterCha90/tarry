import { memo } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { useTr } from '@/i18n';
import { dogArtById } from '@/assets/dogArt';

/** One of the painted presets (dog-01 .. dog-10), drawn as a square picture. */
export const DogAvatar = memo(function DogAvatar({ presetId, size = 40 }: { presetId?: string | null; size?: number }) {
  const tr = useTr();
  const art = dogArtById(presetId);
  return <Image source={art.source} style={{ width: size, height: size, backgroundColor: art.bg }} contentFit="cover" accessibilityLabel={tr('profile.presetPhoto', { label: art.label })} />;
});

/** The agent's profile picture: uploaded image, else the chosen dog preset. */
export function AgentAvatar({ presetId, imageUrl, size = 40 }: { presetId?: string | null; imageUrl?: string | null; size?: number }) {
  const tr = useTr();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
      {imageUrl ? <Image source={{ uri: imageUrl }} style={{ width: size, height: size }} contentFit="cover" accessibilityLabel={tr('profile.agentPhoto')} /> : <DogAvatar presetId={presetId} size={size} />}
    </View>
  );
}
