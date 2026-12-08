import { useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';
import { AppText, Icon, PressableScale, type IconName } from './primitives';

export interface DropdownOption {
  key: string;
  label: string;
}

export interface DropdownAction {
  label: string;
  icon: IconName;
  onPress: () => void;
  testID?: string;
}

const MENU_MIN_WIDTH = 188;
const GAP = 6;

/**
 * Compact header pill that opens a menu anchored under it (Todo/Bookmark categories, Calendar view mode).
 * The menu hangs from the pill's right edge because every caller sits on the right side of the header.
 */
export function Dropdown({
  value,
  options,
  onChange,
  label,
  action,
  maxWidth = 140,
  testID,
}: {
  value: string;
  options: DropdownOption[];
  onChange: (key: string) => void;
  /** Accessibility label for the trigger, e.g. "카테고리". */
  label: string;
  /** Extra row under the options, e.g. "카테고리 관리". */
  action?: DropdownAction;
  maxWidth?: number;
  testID?: string;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const win = useWindowDimensions();
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const [open, setOpen] = useState(false);
  // window position of the trigger; null until measured (tests never measure, so fall back to the top right)
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const current = options.find((o) => o.key === value) ?? options[0];

  const show = () => {
    trigger.current?.measureInWindow((x, y, w, h) => setAnchor({ top: y + h + GAP, right: Math.max(8, win.width - (x + w)) }));
    setOpen(true);
  };
  const close = () => setOpen(false);
  const pick = (key: string) => {
    haptic.tap();
    close();
    if (key !== value) onChange(key);
  };

  return (
    <>
      <View ref={trigger} collapsable={false}>
        <PressableScale
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${current?.label ?? ''}`}
          accessibilityState={{ expanded: open }}
          haptics
          scaleTo={0.95}
          onPress={show}
          style={[styles.trigger, { maxWidth, backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: t.radius.full }]}
        >
          <AppText variant="label" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
            {current?.label ?? ''}
          </AppText>
          <Icon name="chevron-down" size={14} color={t.colors.textMuted} />
        </PressableScale>
      </View>

      <Modal visible={open} transparent animationType="none" onRequestClose={close} statusBarTranslucent>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel={label} />
        {open ? (
          <Animated.View
            testID={testID ? `${testID}-menu` : undefined}
            entering={reduced ? FadeIn.duration(120) : FadeIn.duration(150).easing(Easing.out(Easing.quad))}
            style={[
              styles.menu,
              {
                top: anchor?.top ?? 100,
                right: anchor?.right ?? 16,
                maxHeight: win.height * 0.6,
                backgroundColor: t.colors.surfaceRaised,
                borderColor: t.colors.border,
                borderRadius: t.radius.lg,
              },
            ]}
          >
            <ScrollView bounces={false}>
              {options.map((o) => {
                const selected = o.key === current?.key;
                return (
                  <Pressable
                    key={o.key}
                    testID={testID ? `${testID}-${o.key}` : undefined}
                    accessibilityRole="menuitem"
                    accessibilityState={{ selected }}
                    onPress={() => pick(o.key)}
                    style={({ pressed }) => [styles.item, { backgroundColor: pressed ? t.colors.surfaceSunken : 'transparent' }]}
                  >
                    <AppText weight={selected ? 'semibold' : 'regular'} numberOfLines={1} style={{ flex: 1, color: selected ? t.colors.primary : t.colors.text }}>
                      {o.label}
                    </AppText>
                    {selected ? <Icon name="checkmark" size={18} color={t.colors.primary} /> : null}
                  </Pressable>
                );
              })}
              {action ? (
                <>
                  <View style={[styles.divider, { backgroundColor: t.colors.border }]} />
                  <Pressable
                    testID={action.testID}
                    accessibilityRole="menuitem"
                    onPress={() => {
                      close();
                      action.onPress();
                    }}
                    style={({ pressed }) => [styles.item, { backgroundColor: pressed ? t.colors.surfaceSunken : 'transparent' }]}
                  >
                    <Icon name={action.icon} size={18} color={t.colors.textMuted} />
                    <AppText tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                      {action.label}
                    </AppText>
                  </Pressable>
                </>
              ) : null}
            </ScrollView>
          </Animated.View>
        ) : null}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 36, paddingLeft: 14, paddingRight: 10, borderWidth: 1 },
  menu: {
    position: 'absolute',
    minWidth: MENU_MIN_WIDTH,
    maxWidth: 280,
    paddingVertical: 6,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    overflow: 'hidden',
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 16 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
});
