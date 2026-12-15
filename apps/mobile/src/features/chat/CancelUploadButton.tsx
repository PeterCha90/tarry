import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useTr } from '@/i18n';
import { Icon } from '@/ui/primitives';

/**
 * The small "x" on a file that is still uploading. The visible target is 28pt; hitSlop brings the touch area to 44pt.
 */
export function CancelUploadButton({ name, onPress, color, style }: { name: string; onPress: () => void; color: string; style?: StyleProp<ViewStyle> }) {
  const tr = useTr();
  return (
    <Pressable testID="attachment-cancel-upload" accessibilityRole="button" accessibilityLabel={tr('chat.cancelUpload', { name })} hitSlop={8} onPress={onPress} style={[styles.button, style]}>
      <Icon name="close" size={16} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
