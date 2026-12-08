import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { currentLanguage, useTr } from '@/i18n';
import { useSupport } from '@/data/hooks';
import { SUPPORT_TIERS } from '@/data/supportTiers';
import type { SupportTierId } from '@/data/ports';
import { useTheme } from '@/theme';
import { AppText, Banner, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { DogAvatar } from '@/ui/DogAvatar';
import { haptic } from '@/native/haptics';

/** Softly rounded corners for the 96pt picture, like the sign-in screen's. */
const AVATAR_RADIUS = 24;

/** A tip jar: three one-time purchases. Nothing is unlocked by them. */
export default function SupportScreen() {
  const t = useTheme();
  const tr = useTr();
  const { status, tiers, load, buy, release } = useSupport();
  const [busyId, setBusyId] = useState<SupportTierId | null>(null);
  const [thanked, setThanked] = useState(false);
  const [note, setNote] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    void load();
    return () => {
      void release();
    };
  }, [load, release]);

  const unavailable = status === 'unavailable';
  const canBuy = status === 'ready' && busyId === null;

  const onBuy = async (id: SupportTierId) => {
    if (!canBuy) return;
    setBusyId(id);
    setNote(null);
    const res = await buy(id);
    setBusyId(null);
    if (!res.ok) {
      haptic.error();
      return setNote({ tone: 'danger', text: res.error });
    }
    if (res.value.outcome === 'purchased') {
      haptic.success();
      setThanked(true);
    } else if (res.value.outcome === 'pending') setNote({ tone: 'info', text: tr('support.pending') });
  };

  return (
    <Screen edges={['top', 'bottom']} testID="support-screen">
      <ScreenHeader title={tr('support.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxxl, gap: t.spacing.lg }}>
        <View style={{ alignItems: 'center', gap: t.spacing.md }}>
          {/* the shadow sits on the outer box; the picture is clipped by the inner one */}
          <View style={{ shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, borderRadius: AVATAR_RADIUS, borderCurve: 'continuous', backgroundColor: t.colors.bg, elevation: 4 }}>
            <View style={{ borderRadius: AVATAR_RADIUS, borderCurve: 'continuous', overflow: 'hidden' }}>
              <DogAvatar presetId="dog-01" size={96} />
            </View>
          </View>
          {thanked ? (
            <AppText weight="semibold" style={{ textAlign: 'center' }} testID="support-thanks">
              {tr('support.thanks')}
            </AppText>
          ) : (
            <View style={{ gap: t.spacing.xs }}>
              <AppText weight="semibold" style={{ textAlign: 'center' }}>
                {tr('support.hintFree')}
              </AppText>
              <AppText tone="muted" style={{ textAlign: 'center' }}>
                {tr('support.hintNoUnlock')}
              </AppText>
            </View>
          )}
        </View>

        {unavailable ? <Banner tone="warning" icon="cloud-offline-outline" text={tr('support.storeUnavailable')} /> : null}
        {note ? <Banner tone={note.tone} icon={note.tone === 'info' ? 'time-outline' : 'alert-circle-outline'} text={note.text} /> : null}

        <View style={{ gap: t.spacing.md }}>
          {SUPPORT_TIERS.map((tier) => {
            const price = tiers.find((x) => x.id === tier.id)?.price ?? tier.fallback[currentLanguage()];
            const label = tr(tier.labelKey);
            const busy = busyId === tier.id;
            const disabled = !canBuy;
            return (
              <PressableScale
                key={tier.id}
                testID={`support-${tier.id}`}
                accessibilityRole="button"
                accessibilityLabel={tr('support.cardLabel', { label, price })}
                accessibilityState={{ disabled, busy }}
                disabled={disabled}
                haptics
                onPress={() => void onBuy(tier.id)}
                style={[
                  styles.card,
                  { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: t.radius.lg, padding: t.spacing.lg, gap: t.spacing.md },
                  disabled && !busy && { opacity: 0.5 },
                ]}
              >
                <View style={[styles.emoji, { backgroundColor: t.colors.primarySubtle }]}>
                  <AppText style={{ fontSize: 24, lineHeight: 30 }}>{tier.emoji}</AppText>
                </View>
                <AppText weight="semibold" style={{ flex: 1 }}>
                  {label}
                </AppText>
                {busy ? <ActivityIndicator color={t.colors.primary} testID={`support-${tier.id}-spinner`} /> : (
                  <AppText weight="bold" tone="primary">
                    {price}
                  </AppText>
                )}
              </PressableScale>
            );
          })}
        </View>

        <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
          {tr('support.footnote')}
        </AppText>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', minHeight: 72, borderWidth: StyleSheet.hairlineWidth },
  emoji: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
