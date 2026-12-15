import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut, Keyframe, useReducedMotion } from 'react-native-reanimated';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { Icon, PressableScale } from '@/ui/primitives';

const DURATION = 150;
// a short rise-in; never from scale 0
const popIn = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.9 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(DURATION);

/**
 * Round "back to the newest message" button, placed by the caller's wrapper (bottom right of the list).
 * It is mounted only while shown, so a hidden button can never catch a touch.
 */
export function JumpToLatestButton({ visible, onPress }: { visible: boolean; onPress: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const reduce = useReducedMotion();
  if (!visible) return null;
  return (
    <Animated.View
      pointerEvents="box-none"
      entering={reduce ? FadeIn.duration(DURATION) : popIn}
      exiting={FadeOut.duration(DURATION)}
      style={styles.slot}
    >
      <PressableScale
        testID="jump-to-latest"
        accessibilityRole="button"
        accessibilityLabel={tr('chat.jumpToLatest')}
        haptics
        hitSlop={8}
        onPress={onPress}
        scaleTo={0.92}
        style={[styles.button, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}
      >
        <Icon name="arrow-down" size={20} color={t.colors.text} />
      </PressableScale>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  slot: { position: 'absolute', right: 14, bottom: 12 },
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2A2622',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
});
