import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { NOTICES } from '@tarry/pet/notices';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, IconButton, Screen, ScreenHeader, SectionTitle } from '@/ui/primitives';

/** A licence file breaks its lines at 80 columns, which leaves ragged half lines on a phone: only blank lines are kept. */
// no lookbehind: release builds run on Hermes
const reflow = (text: string) => text.replace(/\n+/g, (breaks) => (breaks.length === 1 ? ' ' : breaks));

/** The open source that ships in the app, with its licence text, and what in the app is not open source. */
export default function NoticesScreen() {
  const t = useTheme();
  const tr = useTr();
  return (
    <Screen edges={['top', 'bottom']} testID="notices-screen">
      <ScreenHeader title={tr('notices.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: t.spacing.xxxl }}>
        {/* above the licences, so that it is read without scrolling past them */}
        <AppText>{tr('notices.artwork')}</AppText>
        {NOTICES.map((notice) => (
          <View key={notice.name}>
            <SectionTitle>{`${notice.name} ${notice.version} · ${notice.licence}`}</SectionTitle>
            {/* English in both languages: the licence is the author's own words */}
            <AppText selectable variant="label" tone="muted">
              {reflow(notice.text)}
            </AppText>
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}
