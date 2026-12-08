/** Small shared building blocks (icons, sheet, pressable row, labels). */
import { memo, useCallback, type ReactNode } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  type AccessibilityRole,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { radius, spacing } from '@tarry/shared/tokens';
import { textStyle, themedStyles, type Theme, sans } from './theme.js';
import { ICON_LABELS_BY_LANG, useI18n } from './i18n.js';

/** Icon allow-list (docs/UI-CATALOG.md `Icon`) mapped to glyphs. Text glyphs keep the bundle free of icon fonts. */
export const ICON_GLYPHS: Record<string, string> = {
  check: '✓',
  close: '✕',
  plus: '＋',
  minus: '－',
  search: '🔍',
  calendar: '📅',
  clock: '🕒',
  bell: '🔔',
  star: '★',
  heart: '♥',
  home: '🏠',
  user: '👤',
  users: '👥',
  settings: '⚙',
  mail: '✉',
  phone: '📞',
  link: '🔗',
  file: '📄',
  folder: '📁',
  image: '🖼',
  trash: '🗑',
  edit: '✎',
  copy: '⧉',
  download: '⬇',
  upload: '⬆',
  share: '↗',
  warning: '⚠',
  info: 'ℹ',
  error: '⛔',
  success: '✔',
  help: '?',
  refresh: '↻',
  'arrow-up': '↑',
  'arrow-down': '↓',
  'arrow-left': '←',
  'arrow-right': '→',
  'chevron-up': '⌃',
  'chevron-down': '⌄',
  'chevron-left': '‹',
  'chevron-right': '›',
  bookmark: '🔖',
  todo: '☑',
  'map-pin': '📍',
  tag: '🏷',
  flag: '⚑',
  lock: '🔒',
  eye: '👁',
  send: '➤',
  sparkles: '✨',
  bolt: '⚡',
  sun: '☀',
  moon: '☾',
  paw: '🐾',
};

/** Korean spoken names (accessibility) for icon-only elements; see `ICON_LABELS_BY_LANG` for English. */
export const ICON_LABELS: Record<string, string> = ICON_LABELS_BY_LANG.ko;

export function iconGlyph(name: string | undefined): string {
  return (name && ICON_GLYPHS[name]) || '•';
}

export const IconGlyph = memo(function IconGlyph({
  name,
  size = 16,
  color,
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  return (
    <Text
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{ fontSize: size, lineHeight: size + 4, color, textAlign: 'center' }}
    >
      {iconGlyph(name)}
    </Text>
  );
});

const useSheetStyles = themedStyles((t) => ({
  backdrop: { flex: 1, backgroundColor: t.colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: t.colors.surfaceRaised,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    maxHeight: '75%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.colors.borderStrong,
    marginBottom: spacing.md,
  },
  title: { ...textStyle(t, 'h4', { fontFamily: sans.semibold }), paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  body: { paddingHorizontal: spacing.lg },
}));

/** Bottom sheet (InfoTip, Select, date picker). Plain RN Modal: no native deps. */
export function Sheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}) {
  const { s } = useSheetStyles();
  const { tx } = useI18n();
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel={tx.close} accessibilityRole="button">
        {/* inner Pressable swallows taps so touching the sheet does not close it */}
        <Pressable style={s.sheet} onPress={noop} accessible={false}>
          <View style={s.grabber} />
          {title ? (
            <Text style={s.title} accessibilityRole="header">
              {title}
            </Text>
          ) : null}
          <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function noop(): void {}

/** Pressable with a minimum 44dp hit target, pressed feedback and a role. */
export const Touch = memo(function Touch({
  onPress,
  children,
  style,
  label,
  role = 'button',
  disabled,
  selected,
  checked,
  hint,
  pressedColor,
  hitSlop,
  testID,
}: {
  onPress?: () => void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  label?: string;
  role?: AccessibilityRole;
  disabled?: boolean;
  selected?: boolean;
  checked?: boolean | 'mixed';
  hint?: string;
  pressedColor?: string;
  hitSlop?: number;
  testID?: string;
}) {
  const press = useCallback(() => onPress?.(), [onPress]);
  return (
    <Pressable
      onPress={press}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled, selected, checked }}
      hitSlop={hitSlop ?? 6}
      testID={testID}
      style={({ pressed }) => [style, pressed && pressedColor ? { backgroundColor: pressedColor } : null, disabled ? { opacity: 0.5 } : null]}
    >
      {children}
    </Pressable>
  );
});

export function labelStyle(t: Theme): TextStyle {
  return textStyle(t, 'label', { color: t.colors.textMuted, fontFamily: sans.medium });
}
