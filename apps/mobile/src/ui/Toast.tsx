import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeOutDown } from 'react-native-reanimated';
import { riseIn } from '@/ui/motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Tone } from '@tarry/shared/tokens';
import { createStore } from '@/data/store';
import { useTheme } from '@/theme';
import { AppText, Icon, type IconName } from './primitives';

export interface ToastInput {
  message: string;
  tone?: Tone;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface ToastState extends ToastInput {
  id: number;
}

/** The height of the dog's floor while a tab in sight leaves one: a toast stands above it. */
export const toastFloor = createStore(0);

const ToastContext = createContext<{ show: (t: ToastInput) => void }>({ show: () => undefined });

export function useToast() {
  return useContext(ToastContext);
}

const ICONS: Record<Tone, IconName> = {
  neutral: 'information-circle',
  info: 'information-circle',
  success: 'checkmark-circle',
  warning: 'alert-circle',
  danger: 'close-circle',
};

export function ToastProvider({ children, bottomOffset = 0 }: { children: ReactNode; bottomOffset?: number }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const floor = useSyncExternalStore(toastFloor.subscribe, toastFloor.getSnapshot, toastFloor.getSnapshot);
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const counter = useRef(0);

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setToast(null);
  }, []);

  const show = useCallback((input: ToastInput) => {
    if (timer.current) clearTimeout(timer.current);
    counter.current += 1;
    setToast({ ...input, id: counter.current });
    timer.current = setTimeout(() => setToast(null), input.durationMs ?? (input.actionLabel ? 5000 : 3200));
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const value = useMemo(() => ({ show }), [show]);
  const tone = toast?.tone ?? 'neutral';

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? (
        <Animated.View
          key={toast.id}
          entering={riseIn()}
          exiting={FadeOutDown.duration(160)}
          pointerEvents="box-none"
          style={[styles.wrap, { bottom: insets.bottom + 72 + bottomOffset + floor }]}
        >
          <View
            accessibilityLiveRegion="polite"
            style={[styles.toast, { backgroundColor: t.isDark ? t.colors.surfaceRaised : '#2A2622', borderRadius: t.radius.lg, borderColor: t.colors.border }]}
          >
            <Icon name={ICONS[tone]} size={20} color={tone === 'neutral' ? '#F3EEE8' : t.tones[tone].solid} />
            <AppText variant="label" style={{ flex: 1, color: '#F3EEE8' }}>
              {toast.message}
            </AppText>
            {toast.actionLabel ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => {
                  toast.onAction?.();
                  dismiss();
                }}
              >
                <AppText variant="label" weight="bold" style={{ color: t.isDark ? t.colors.primary : '#F29A55' }}>
                  {toast.actionLabel}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderWidth: StyleSheet.hairlineWidth },
});
