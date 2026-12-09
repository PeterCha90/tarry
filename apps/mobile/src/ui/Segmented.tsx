import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';
import { AppText } from './primitives';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** Space between the track's edge and the choices. */
const INSET = 3;

export interface SegmentedItem<T extends string> {
  id: T;
  label: string;
  testID?: string;
}

/**
 * One row of choices where exactly one is picked: the same control as the PC app's `Segmented`.
 * The light pill slides under the picked choice. Its position is a share of its own width, so nothing has to be
 * measured and the first frame is already right. With reduced motion the pill jumps instead of sliding.
 */
export function Segmented<T extends string>({ items, value, onChange, label, kind = 'radio' }: { items: readonly SegmentedItem<T>[]; value: T; onChange: (v: T) => void; label: string; /** `tab` when the choices switch between views (a tab bar), `radio` when they set a value. */ kind?: 'radio' | 'tab' }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const index = Math.max(0, items.findIndex((i) => i.id === value));
  const at = useSharedValue(index);

  useEffect(() => {
    at.value = reduced ? index : withTiming(index, { duration: 200, easing: EASE_OUT });
  }, [at, index, reduced]);

  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: `${at.value * 100}%` }] }));

  return (
    <View accessibilityRole={kind === 'tab' ? 'tablist' : 'radiogroup'} accessibilityLabel={label} style={[styles.track, { backgroundColor: t.colors.surfaceSunken, borderRadius: t.radius.md }]}>
      <View style={styles.row}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.pill,
            { width: `${100 / items.length}%`, backgroundColor: t.colors.surfaceRaised, borderRadius: t.radius.md - INSET, shadowOpacity: t.isDark ? 0.4 : 0.12 },
            pill,
          ]}
        />
        {items.map((item) => {
          const picked = item.id === value;
          return (
            <Pressable
              key={item.id}
              testID={item.testID}
              accessibilityRole={kind}
              accessibilityLabel={item.label}
              accessibilityState={kind === 'tab' ? { selected: picked } : { checked: picked }}
              // the row is 38pt tall inside a 44pt track: the slop makes every choice a full 44pt target
              hitSlop={{ top: INSET, bottom: INSET }}
              onPress={() => {
                if (picked) return;
                haptic.tap();
                onChange(item.id);
              }}
              style={styles.choice}
            >
              <AppText variant="label" weight="semibold" numberOfLines={1} style={{ color: picked ? t.colors.text : t.colors.textMuted }}>
                {item.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { padding: INSET },
  row: { flexDirection: 'row' },
  pill: { position: 'absolute', top: 0, bottom: 0, left: 0, shadowColor: '#000000', shadowOffset: { width: 0, height: 1 }, shadowRadius: 2, elevation: 1 },
  choice: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
});
