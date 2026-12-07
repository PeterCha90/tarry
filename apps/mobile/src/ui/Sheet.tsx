import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, SlideInDown, SlideOutDown, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, IconButton } from './primitives';

const ENTER_MS = 300;
const EXIT_MS = 220;
// Sheets open from a tap, not a fling: no spring (it overshot and bounced). The iOS sheet curve glides in and
// settles quietly; reduced motion keeps only the fade.
const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1);
const SHEET_IN = SlideInDown.duration(ENTER_MS).easing(EASE_SHEET);
const SHEET_OUT = SlideOutDown.duration(EXIT_MS).easing(EASE_SHEET);
const SHEET_IN_REDUCED = FadeIn.duration(200);
const SHEET_OUT_REDUCED = FadeOut.duration(160);

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children?: ReactNode;
  /** Pin a footer (primary action) under the scrolling content. */
  footer?: ReactNode;
  /** Fraction of screen height for the max sheet height. */
  maxHeight?: number;
  testID?: string;
}

/** Bottom sheet: dimmed backdrop, quiet slide-up, keyboard aware, tap outside to dismiss. */
export function Sheet({ visible, onClose, title, children, footer, testID }: SheetProps) {
  const t = useTheme();
  const tr = useTr();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const [shown, setShown] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      setShown(true);
      return;
    }
    setShown(false);
    const id = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(id);
  }, [visible]);

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {shown ? (
          <Animated.View entering={FadeIn.duration(240)} exiting={FadeOut.duration(EXIT_MS)} style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.overlay }]}>
            <Pressable style={styles.fill} onPress={onClose} accessibilityLabel={tr('common.close')} accessibilityRole="button" />
          </Animated.View>
        ) : null}
        <View style={styles.bottom} pointerEvents="box-none">
          {shown ? (
            <Animated.View
              testID={testID}
              entering={reduced ? SHEET_IN_REDUCED : SHEET_IN}
              exiting={reduced ? SHEET_OUT_REDUCED : SHEET_OUT}
              style={[
                styles.sheet,
                {
                  backgroundColor: t.colors.surfaceRaised,
                  borderTopLeftRadius: t.radius.xl,
                  borderTopRightRadius: t.radius.xl,
                  paddingBottom: Math.max(insets.bottom, 12),
                },
              ]}
            >
              <View style={[styles.grabber, { backgroundColor: t.colors.borderStrong }]} />
              {title ? (
                <View style={styles.titleRow}>
                  <AppText variant="h3" style={{ flex: 1 }} accessibilityRole="header">
                    {title}
                  </AppText>
                  <IconButton name="close" label={tr('common.close')} onPress={onClose} tone="filled" size={18} />
                </View>
              ) : null}
              <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.md }}>
                {children}
              </ScrollView>
              {footer ? <View style={{ paddingHorizontal: t.spacing.lg, paddingTop: t.spacing.sm }}>{footer}</View> : null}
            </Animated.View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bottom: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  sheet: { maxHeight: '88%' },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginTop: 8, marginBottom: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 8 },
});
