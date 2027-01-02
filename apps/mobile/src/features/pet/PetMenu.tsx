/** The small menu over the dog: feed it or play with it. A tap anywhere else closes it. */
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { feedChoice } from '@tarry/shared';
import { usePet } from '@/data/hooks';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText } from '@/ui/primitives';

const WIDTH = 232;
const EDGE = 8;

/** The menu's left edge for a dog at `at`, kept whole inside a view `width` points wide. */
export const menuLeft = (at: number, width: number) => Math.min(Math.max(at - WIDTH / 2, EDGE), Math.max(EDGE, width - WIDTH - EDGE));

interface Props {
  /** Where the menu stands: `left` from `menuLeft`, and `top` or `bottom`. */
  place: ViewStyle;
  /** The area that closes it. */
  outside: ViewStyle;
  onFeed: () => void;
  onPlay: () => void;
  onClose: () => void;
}

export function PetMenu({ place, outside, onFeed, onPlay, onClose }: Props) {
  const t = useTheme();
  const tr = useTr();
  const { view, online } = usePet();
  const nothing = !!view && feedChoice(view) === null;
  /** Why something here cannot be done. */
  const reason = !online ? tr('pet.offline') : nothing ? tr('pet.nothingToFeed') : null;

  const choice = (id: 'feed' | 'play', onPress: () => void, disabled = false) => (
    <Pressable
      testID={`pet-menu-${id}`}
      accessibilityRole="button"
      accessibilityLabel={tr(`pet.${id}`)}
      accessibilityHint={disabled ? (reason ?? undefined) : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, { borderRadius: t.radius.md, backgroundColor: pressed ? t.colors.primarySubtle : t.colors.surfaceSunken }]}
    >
      <AppText weight="semibold" tone={disabled ? 'muted' : undefined}>
        {tr(`pet.${id}`)}
      </AppText>
    </Pressable>
  );

  return (
    <>
      <Pressable testID="pet-menu-outside" accessibilityRole="button" accessibilityLabel={tr('pet.closeMenu')} onPress={onClose} style={[styles.outside, outside]} />
      <View testID="pet-menu" style={[styles.menu, place, { borderRadius: t.radius.lg, backgroundColor: t.colors.surfaceRaised, borderColor: t.colors.border }]}>
        <View style={styles.row}>
          {choice('feed', onFeed, !view || !online || nothing)}
          {choice('play', onPlay, !online)}
        </View>
        {reason ? (
          <AppText variant="caption" tone="muted" style={styles.reason}>
            {reason}
          </AppText>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  outside: { position: 'absolute' },
  menu: { position: 'absolute', width: WIDTH, padding: 6, gap: 4, borderWidth: StyleSheet.hairlineWidth, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  row: { flexDirection: 'row', gap: 6 },
  choice: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  reason: { textAlign: 'center' },
});
