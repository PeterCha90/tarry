import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { SlashItem } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, PressableScale } from '@/ui/primitives';

const ROW_HEIGHT = 48;

/** The `/` autocomplete above the composer. Opacity-only entrance: it must not move the composer's layout through an animation. */
export function SlashMenu({ items, onPick }: { items: SlashItem[]; onPick: (item: SlashItem) => void }) {
  const t = useTheme();
  const tr = useTr();
  if (items.length === 0) return null;
  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      testID="slash-menu"
      accessibilityRole="menu"
      accessibilityLabel={tr('chat.slashMenu')}
      style={[styles.menu, { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: t.radius.lg }]}
    >
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
      {items.map((item) => (
        <PressableScale
          key={`${item.kind}-${item.name}`}
          testID={`slash-item-${item.name}`}
          accessibilityRole="button"
          accessibilityLabel={`/${item.name}, ${item.description}`}
          scaleTo={0.98}
          onPress={() => onPick(item)}
          style={styles.row}
        >
          <View style={{ flex: 1 }}>
            <AppText variant="body" weight="semibold" tone={item.kind === 'command' ? 'primary' : 'default'}>
              {`/${item.name}`}
            </AppText>
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {item.description}
            </AppText>
          </View>
        </PressableScale>
      ))}
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  menu: { borderWidth: StyleSheet.hairlineWidth, marginBottom: 8, overflow: 'hidden' },
  // about five rows; the rest scrolls so the chat stays visible above an open keyboard
  scroll: { maxHeight: 5 * ROW_HEIGHT },
  row: { minHeight: ROW_HEIGHT, paddingHorizontal: 14, paddingVertical: 6, justifyContent: 'center' },
});
