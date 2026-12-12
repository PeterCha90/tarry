import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '@/theme';
import { AppText, Icon, IconButton, PressableScale, Separator, type IconName } from '@/ui/primitives';

/**
 * One line of the storage list: a folder, a file, a file from a memo, or an upload in progress.
 * No fixed height: the row grows with the system font size instead of clipping the name.
 */
export function StorageRow({
  testID,
  icon,
  thumbUri,
  title,
  subtitle,
  chevron = false,
  busy = false,
  onPress,
  onLongPress,
  menuLabel,
  onMenu,
  cancelLabel,
  onCancel,
  selecting = false,
  selected = false,
  onToggle,
}: {
  testID?: string;
  icon: IconName;
  /** Local image to draw instead of the icon. Never downloaded just for the thumbnail. */
  thumbUri?: string | null;
  title: string;
  subtitle: string;
  chevron?: boolean;
  /** Spinner instead of the icon (an upload in progress). */
  busy?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  menuLabel?: string;
  onMenu?: () => void;
  /** An upload in progress: the "x" at the trailing edge that stops it. */
  cancelLabel?: string;
  onCancel?: () => void;
  /** Selection mode: a check mark leads the row, a tap toggles it, and the menu, chevron and long press are gone. */
  selecting?: boolean;
  selected?: boolean;
  /** Present on rows that can be selected; the others are dimmed and do not react while selecting. */
  onToggle?: () => void;
}) {
  const t = useTheme();
  const showMenu = !selecting && !!onMenu;
  const showCancel = !selecting && !!onCancel;
  const pickable = selecting && !!onToggle;
  return (
    <>
      <View style={[styles.row, { paddingLeft: t.spacing.lg, paddingRight: showMenu || showCancel ? t.spacing.xs : t.spacing.lg }, selecting && !pickable ? styles.dim : null]}>
        {/* The pressable only styles its inner view, so the row's remaining width is claimed out here. Without this
            the pressable shrank to the thumbnail and the name and the size line had no room at all. */}
        <View style={styles.grow}>
        <PressableScale
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={`${title}, ${subtitle}`}
          disabled={selecting ? !onToggle : !onPress}
          onPress={selecting ? onToggle : onPress}
          onLongPress={selecting ? undefined : onLongPress}
          accessibilityState={selecting ? { selected: pickable && selected, disabled: !pickable } : undefined}
          scaleTo={0.98}
          style={styles.main}
        >
          {pickable ? <Icon name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={selected ? t.colors.primary : t.colors.textMuted} /> : null}
          <View style={[styles.thumb, { backgroundColor: t.colors.primarySubtle, borderRadius: t.radius.md }]}>
            {busy ? (
              <ActivityIndicator size="small" color={t.colors.primary} />
            ) : thumbUri ? (
              <Image source={{ uri: thumbUri }} style={styles.thumbImage} contentFit="cover" accessibilityIgnoresInvertColors />
            ) : (
              <Icon name={icon} size={20} color={t.colors.primary} />
            )}
          </View>
          <View style={styles.text}>
            <AppText variant="body" weight="medium" numberOfLines={1}>
              {title}
            </AppText>
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </AppText>
          </View>
          {chevron && !selecting ? <Icon name="chevron-forward" size={18} color={t.colors.textMuted} /> : null}
        </PressableScale>
        </View>
        {showMenu ? <IconButton name="ellipsis-horizontal" label={menuLabel ?? ''} size={20} onPress={onMenu} testID={testID ? `${testID}-menu` : undefined} /> : null}
        {showCancel ? <IconButton name="close" label={cancelLabel ?? ''} size={20} onPress={onCancel} testID={testID ? `${testID}-cancel` : undefined} /> : null}
      </View>
      <Separator />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  dim: { opacity: 0.4 },
  grow: { flex: 1, minWidth: 0 },
  main: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 },
  text: { flex: 1, minWidth: 0 },
  thumb: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumbImage: { width: 40, height: 40 },
});
