import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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

// iOS will not present a modal while another one is still presented, and it fails silently: the new sheet never
// shows although React believes it is open. A closing sheet keeps its Modal up for the slide-out, so a sheet opened
// from another sheet (menu -> edit) waits here until every closing sheet is really gone.
const DISMISS_FALLBACK_MS = 120; // Android never reports the dismissal; iOS reports it sooner than this
let closingSheets = 0;
const waitingToOpen = new Set<() => void>();

function sheetClosingStarted(): void {
  closingSheets += 1;
}
function sheetClosingEnded(): void {
  closingSheets = Math.max(0, closingSheets - 1);
  if (closingSheets > 0) return;
  const run = [...waitingToOpen];
  waitingToOpen.clear();
  for (const open of run) open();
}

/**
 * Run `fn` once no sheet is closing (at once when none is): for something that should follow a sheet, like
 * putting the cursor in a field under it. Returns a cancel.
 */
export function afterSheetsClose(fn: () => void): () => void {
  if (closingSheets === 0) {
    fn();
    return () => {};
  }
  waitingToOpen.add(fn);
  return () => {
    waitingToOpen.delete(fn);
  };
}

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

  // true from the start of the slide-out until the system has taken this sheet's Modal away
  const closing = useRef(false);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closed = useCallback(() => {
    if (fallback.current) clearTimeout(fallback.current);
    fallback.current = null;
    if (!closing.current) return;
    closing.current = false;
    sheetClosingEnded();
  }, []);

  useEffect(() => {
    if (visible) {
      closed(); // reopened during its own slide-out: its Modal never left
      const open = () => {
        setMounted(true);
        setShown(true);
      };
      if (closingSheets === 0) {
        open();
        return;
      }
      waitingToOpen.add(open);
      return () => {
        waitingToOpen.delete(open);
      };
    }
    if (!mounted) return;
    setShown(false);
    if (!closing.current) {
      closing.current = true;
      sheetClosingStarted();
    }
    const id = setTimeout(() => {
      setMounted(false);
      fallback.current = setTimeout(closed, DISMISS_FALLBACK_MS);
    }, EXIT_MS);
    return () => clearTimeout(id);
    // `mounted` is read, not watched: this runs only when the caller opens or closes the sheet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, closed]);

  // removed from the tree while closing: do not leave other sheets waiting
  useEffect(() => closed, [closed]);

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} onDismiss={closed} statusBarTranslucent>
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
  // in the flow, not absolute: the keyboard view makes room with padding, and padding does not move absolute children
  bottom: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '88%' },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginTop: 8, marginBottom: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 8 },
});
