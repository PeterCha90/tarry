import { useRef, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText } from './primitives';

/** Six big digit boxes backed by one hidden numeric input (OTP, pairing code, force-release code). */
export function CodeInput({ value, onChange, length = 6, autoFocus, testID, error }: { value: string; onChange: (v: string) => void; length?: number; autoFocus?: boolean; testID?: string; error?: boolean }) {
  const t = useTheme();
  const tr = useTr();
  const ref = useRef<ComponentRef<typeof TextInput>>(null);
  const digits = value.padEnd(length, ' ').split('').slice(0, length);
  return (
    <Pressable accessibilityLabel={tr('auth.codeInputLabel', { length })} onPress={() => ref.current?.focus()} style={styles.row}>
      {digits.map((d, i) => {
        const active = i === Math.min(value.length, length - 1);
        return (
          <View
            key={i}
            style={[
              styles.box,
              {
                backgroundColor: t.colors.surface,
                borderRadius: t.radius.md,
                borderColor: error ? t.tones.danger.solid : active ? t.colors.primary : t.colors.border,
                borderWidth: active ? 2 : 1,
              },
            ]}
          >
            <AppText variant="h2">{d.trim()}</AppText>
          </View>
        );
      })}
      <TextInput
        ref={ref}
        testID={testID}
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, length))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={length}
        autoFocus={autoFocus}
        caretHidden
        style={styles.hidden}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  box: { flex: 1, height: 58, alignItems: 'center', justifyContent: 'center' },
  hidden: { position: 'absolute', opacity: 0.01, width: '100%', height: '100%' },
});
