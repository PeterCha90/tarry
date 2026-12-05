import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useTheme } from '@/theme';
import { AppText, Screen } from '@/ui/primitives';
import { DogAvatar } from '@/ui/DogAvatar';

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  const t = useTheme();
  return (
    <Screen edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: t.spacing.xl, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <Animated.View entering={FadeInDown.duration(380)} style={{ alignItems: 'center', marginBottom: t.spacing.xl }}>
            <View style={{ shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, borderRadius: 48, elevation: 4 }}>
              <DogAvatar presetId="dog-01" size={96} />
            </View>
            <AppText variant="h1" style={{ marginTop: t.spacing.lg }} accessibilityRole="header">
              {title}
            </AppText>
            {subtitle ? (
              <AppText tone="muted" style={{ marginTop: t.spacing.xs, textAlign: 'center' }}>
                {subtitle}
              </AppText>
            ) : null}
          </Animated.View>
          <Animated.View entering={FadeInDown.delay(80).duration(380)} style={{ gap: t.spacing.md }}>
            {children}
          </Animated.View>
          {footer ? <View style={{ marginTop: t.spacing.xl, alignItems: 'center' }}>{footer}</View> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
