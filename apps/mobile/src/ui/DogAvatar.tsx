import { memo } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { useTr } from '@/i18n';
import { dogArtById } from '@/assets/dogArt';

/** One of the painted presets (dog-01 .. dog-11), drawn as a square picture. */
export const DogAvatar = memo(function DogAvatar({ presetId, size = 40 }: { presetId?: string | null; size?: number }) {
  const tr = useTr();
  const art = dogArtById(presetId);
  return <Image source={art.source} style={{ width: size, height: size, backgroundColor: art.bg }} contentFit="cover" accessibilityLabel={tr('profile.presetPhoto', { label: art.label })} />;
});

/** The agent's profile picture: the chosen dog preset, cropped to a circle. */
export function AgentAvatar({ presetId, size = 40 }: { presetId?: string | null; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
      <DogAvatar presetId={presetId} size={size} />
    </View>
  );
}
