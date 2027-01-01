import { useCallback, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import type { Tone } from '@tarry/shared/tokens';
import { useTheme } from '@/theme';
import { sans, titleFont } from '@/theme/fonts';
import { haptic } from '@/native/haptics';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 22, color, style }: { name: IconName; size?: number; color?: string; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  // decorative: without this VoiceOver reads the icon font's private glyph as part of the button's name
  return <Ionicons name={name} size={size} color={color ?? t.colors.text} style={style} accessible={false} accessibilityElementsHidden importantForAccessibility="no" />;
}

// ---- text ----------------------------------------------------------------------

export type TextVariant = 'caption' | 'label' | 'body' | 'h4' | 'h3' | 'h2' | 'h1';
export type TextTone = 'default' | 'muted' | 'primary' | 'danger' | 'success' | 'inverse';

export interface AppTextProps {
  children?: ReactNode;
  variant?: TextVariant;
  tone?: TextTone;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
  accessibilityRole?: 'header' | 'text';
  testID?: string;
}

export function AppText({ variant = 'body', tone = 'default', weight, style, ...rest }: AppTextProps) {
  const t = useTheme();
  const color =
    tone === 'muted' ? t.colors.textMuted
    : tone === 'primary' ? t.colors.primary
    : tone === 'danger' ? t.tones.danger.solid
    : tone === 'success' ? t.tones.success.solid
    : tone === 'inverse' ? t.colors.textInverse
    : t.colors.text;
  const defaultWeight = variant.startsWith('h') ? 'bold' : variant === 'label' ? 'medium' : 'regular';
  // the weight is a font file (Pretendard-Regular .. Pretendard-Bold), not `fontWeight`: see theme/fonts.ts
  // iOS otherwise wraps Korean in the middle of a word. Android's Text has no prop for this.
  return <Text lineBreakStrategyIOS="hangul-word" {...rest} style={[t.type[variant], { color, fontFamily: sans[weight ?? defaultWeight] }, style]} />;
}

// ---- pressable with spring scale -------------------------------------------------

export interface PressableScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  scaleTo?: number;
  haptics?: boolean;
}

export function PressableScale({ style, children, scaleTo = 0.97, haptics = false, onPress, onPressIn, onPressOut, ...rest }: PressableScaleProps) {
  const s = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        s.value = withSpring(scaleTo, { duration: 180, dampingRatio: 0.8 });
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        s.value = withSpring(1, { duration: 260, dampingRatio: 0.7 });
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptics) haptic.light();
        onPress?.(e);
      }}
    >
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </Pressable>
  );
}

// ---- button ----------------------------------------------------------------------

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Button({ label, onPress, variant = 'primary', size = 'md', icon, loading, disabled, fullWidth = true, style, testID }: ButtonProps) {
  const t = useTheme();
  const inactive = disabled || loading;
  const bg =
    variant === 'primary' ? t.colors.primary
    : variant === 'danger' ? t.tones.danger.solid
    : variant === 'secondary' ? t.colors.surfaceSunken
    : 'transparent';
  const fg =
    variant === 'primary' ? t.colors.primaryText
    : variant === 'danger' ? '#FFFFFF'
    : variant === 'ghost' ? t.colors.primary
    : t.colors.text;
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      haptics
      onPress={onPress}
      style={[
        styles.button,
        size === 'sm' && styles.buttonSm,
        { backgroundColor: bg, borderRadius: t.radius.lg, opacity: inactive ? 0.5 : 1 },
        !fullWidth && { alignSelf: 'flex-start' },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} color={fg} /> : null}
      <AppText variant={size === 'sm' ? 'label' : 'h4'} weight="semibold" style={{ color: fg }}>
        {label}
      </AppText>
    </PressableScale>
  );
}

export function IconButton({ name, onPress, label, size = 22, color, tone = 'plain', disabled = false, testID }: { name: IconName; onPress?: () => void; label: string; size?: number; color?: string; tone?: 'plain' | 'filled' | 'primary'; disabled?: boolean; testID?: string }) {
  const t = useTheme();
  const bg = tone === 'filled' ? t.colors.surfaceSunken : tone === 'primary' ? t.colors.primary : 'transparent';
  const fg = color ?? (tone === 'primary' ? t.colors.primaryText : t.colors.text);
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={disabled ? { disabled: true } : undefined} disabled={disabled} haptics onPress={onPress} scaleTo={0.9} hitSlop={8} style={[styles.iconButton, { backgroundColor: bg, borderRadius: t.radius.full }]}>
      <Icon name={name} size={size} color={fg} />
    </PressableScale>
  );
}

// ---- inputs ----------------------------------------------------------------------

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  error?: string | null;
  hint?: string;
  icon?: IconName;
  right?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

export function TextField({ label, error, hint, icon, right, containerStyle, ...input }: TextFieldProps) {
  const t = useTheme();
  return (
    <View style={containerStyle}>
      {label ? (
        <AppText variant="label" tone="muted" style={{ marginBottom: t.spacing.xs }}>
          {label}
        </AppText>
      ) : null}
      <View
        style={[
          styles.field,
          { backgroundColor: t.colors.surface, borderColor: error ? t.tones.danger.solid : t.colors.border, borderRadius: t.radius.md },
        ]}
      >
        {icon ? <Icon name={icon} size={18} color={t.colors.textMuted} /> : null}
        <TextInput
          {...input}
          accessibilityLabel={input.accessibilityLabel ?? label}
          placeholderTextColor={t.colors.textMuted}
          selectionColor={t.colors.primary}
          style={[styles.input, input.multiline && styles.inputMulti, { color: t.colors.text, fontFamily: sans.regular, fontSize: t.type.body.fontSize }]}
        />
        {right}
      </View>
      {error ? (
        <AppText variant="caption" tone="danger" style={{ marginTop: t.spacing.xs }}>
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" tone="muted" style={{ marginTop: t.spacing.xs }}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

// ---- surfaces --------------------------------------------------------------------

export function Card({ children, style, padded = true }: { children?: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={[
        { backgroundColor: t.colors.surface, borderRadius: t.radius.lg, borderColor: t.colors.border, borderWidth: StyleSheet.hairlineWidth },
        padded && { padding: t.spacing.lg },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Space kept above a screen's content. Dynamic Island iPhones report about 60pt although the island ends near
 * 48pt, which leaves a wide empty band above every title: those screens start 8pt higher. Smaller insets
 * (a plain status bar, a notch) are used as they are, so nothing slides under the clock.
 */
export function screenTopInset(top: number): number {
  if (top >= 55) return top - 8;
  // a modal sheet has no inset of its own: keep its title off the sheet's edge
  return Math.max(top, 6);
}

export function Screen({ children, edges = ['top'], style, testID }: { children?: ReactNode; edges?: Edge[]; style?: StyleProp<ViewStyle>; testID?: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const top = edges.includes('top') ? screenTopInset(insets.top) : 0;
  return (
    <SafeAreaView testID={testID} edges={edges.filter((e) => e !== 'top')} style={[{ flex: 1, backgroundColor: t.colors.bg, paddingTop: top }, style]}>
      {children}
    </SafeAreaView>
  );
}

export function ScreenHeader({ title, subtitle, right, left }: { title: string; subtitle?: string; right?: ReactNode; left?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={[styles.header, { paddingHorizontal: t.spacing.lg }]}>
      {left}
      <View style={{ flex: 1 }}>
        <AppText variant="h2" accessibilityRole="header" style={{ fontFamily: titleFont(title) }}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="label" tone="muted">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function Badge({ text, tone = 'neutral', icon }: { text: string; tone?: Tone; icon?: IconName }) {
  const t = useTheme();
  const c = t.tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderRadius: t.radius.full }]}>
      {icon ? <Icon name={icon} size={12} color={c.fg} /> : null}
      <AppText variant="caption" weight="semibold" style={{ color: c.fg }}>
        {text}
      </AppText>
    </View>
  );
}

/** `compact` is a fixed 36pt pill (matches the header Dropdown) for use beside it. */
export function Chip({ label, selected, onPress, icon, testID, compact }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; testID?: string; compact?: boolean }) {
  const t = useTheme();
  const onTap = useCallback(() => {
    haptic.tap();
    onPress?.();
  }, [onPress]);
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onTap}
      scaleTo={0.94}
      style={[
        styles.chip,
        compact && { height: 36, paddingVertical: 0, paddingHorizontal: 12, gap: 4 },
        {
          backgroundColor: selected ? t.colors.primary : t.colors.surface,
          borderColor: selected ? t.colors.primary : t.colors.border,
          borderRadius: t.radius.full,
        },
      ]}
    >
      {icon ? <Icon name={icon} size={14} color={selected ? t.colors.primaryText : t.colors.textMuted} /> : null}
      <AppText variant="label" weight="semibold" numberOfLines={1} style={{ color: selected ? t.colors.primaryText : t.colors.text }}>
        {label}
      </AppText>
    </PressableScale>
  );
}

export function EmptyState({ icon, title, description, action }: { icon: IconName; title: string; description?: string; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: t.colors.primarySubtle, borderRadius: t.radius.full }]}>
        <Icon name={icon} size={30} color={t.colors.primary} />
      </View>
      <AppText variant="h4" style={{ textAlign: 'center', marginTop: t.spacing.md }}>
        {title}
      </AppText>
      {description ? (
        <AppText variant="body" tone="muted" style={{ textAlign: 'center', marginTop: t.spacing.xs }}>
          {description}
        </AppText>
      ) : null}
      {action ? <View style={{ marginTop: t.spacing.lg }}>{action}</View> : null}
    </View>
  );
}

export function Banner({ text, tone = 'warning', icon, action }: { text: string; tone?: Tone; icon?: IconName; action?: ReactNode }) {
  const t = useTheme();
  const c = t.tones[tone];
  return (
    <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: c.bg, borderColor: c.border, borderRadius: t.radius.md }]}>
      {icon ? <Icon name={icon} size={18} color={c.fg} /> : null}
      <AppText variant="label" style={{ color: c.fg, flex: 1 }}>
        {text}
      </AppText>
      {action}
    </View>
  );
}

export function Separator() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.colors.border }} />;
}

export function SectionTitle({ children }: { children: string }) {
  const t = useTheme();
  return (
    <AppText variant="label" tone="muted" weight="semibold" style={{ marginTop: t.spacing.xl, marginBottom: t.spacing.sm, marginLeft: t.spacing.xs }}>
      {children}
    </AppText>
  );
}

export function ListRow({ icon, title, subtitle, right, onPress, tone, testID }: { icon?: IconName; title: string; subtitle?: string; right?: ReactNode; onPress?: () => void; tone?: 'danger'; testID?: string }) {
  const t = useTheme();
  const color = tone === 'danger' ? t.tones.danger.solid : t.colors.text;
  const content = (
    <View style={[styles.row, { paddingHorizontal: t.spacing.lg }]}>
      {icon ? (
        <View style={[styles.rowIcon, { backgroundColor: tone === 'danger' ? t.tones.danger.bg : t.colors.primarySubtle, borderRadius: t.radius.md }]}>
          <Icon name={icon} size={18} color={tone === 'danger' ? t.tones.danger.solid : t.colors.primary} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <AppText variant="body" weight="medium" style={{ color }}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" tone="muted">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-forward" size={18} color={t.colors.textMuted} /> : null)}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => ({ backgroundColor: pressed ? t.colors.surfaceSunken : 'transparent' })}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 52, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonSm: { minHeight: 36, paddingHorizontal: 14 },
  iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  field: { minHeight: 50, borderWidth: 1, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { flex: 1, paddingVertical: 12 },
  // a note box: a few lines tall, text starts at the top
  inputMulti: { minHeight: 96, maxHeight: 220, textAlignVertical: 'top' },
  // minHeight = a 40pt button row plus the padding: a title sits at the same height with or without buttons beside it
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 2, paddingBottom: 8, minHeight: 50 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1 },
  empty: { alignItems: 'center', paddingHorizontal: 32, paddingVertical: 48 },
  emptyIcon: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1 },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  rowIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
});
