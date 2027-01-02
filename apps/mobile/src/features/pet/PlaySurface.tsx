/** What play mode lays over the dog's picture: a finger flicks the boomerang from anywhere on it. */
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import type { RefObject } from 'react';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { IconButton } from '@/ui/primitives';
import { FLICK_LEAST, type DogPlay } from './dogPlay';

/** What a screen reader's double tap throws, in points per second. */
const SPOKEN_THROW = { x: 0, y: -4 * FLICK_LEAST };

export function PlaySurface({ dog, onClose }: { dog: RefObject<DogPlay | null>; onClose: () => void }) {
  const tr = useTr();
  const t = useTheme();
  const pan = usePanGesture({
    testID: 'pet-flick',
    runOnJS: true,
    onUpdate: (e) => dog.current?.hold(e.translationX, e.translationY),
    onDeactivate: (e) => dog.current?.release(e.canceled ? 0 : e.velocityX, e.canceled ? 0 : e.velocityY),
  });
  return (
    <View testID="pet-play-area" style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={tr('pet.throwIt')}
          accessibilityHint={tr('pet.flickHint')}
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={() => dog.current?.release(SPOKEN_THROW.x, SPOKEN_THROW.y)}
          style={StyleSheet.absoluteFill}
        />
      </GestureDetector>
      <View style={[styles.close, { backgroundColor: t.colors.surfaceRaised, borderColor: t.colors.border }]}>
        <IconButton testID="pet-play-close" name="close" label={tr('pet.closePlay')} onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ close: { position: 'absolute', top: 8, right: 8, width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 1 } });
