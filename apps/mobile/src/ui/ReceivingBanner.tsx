import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTr } from '@/i18n';
import { shareReceivedFile } from '@/native/fileTransfer';
import { receivedFraction, receiving, type ReceivedNotice } from '@/native/receiving';
import { useTheme } from '@/theme';
import { AppText, Icon } from './primitives';

/** How long receiving must run before the pill shows: a small file never flashes it. */
const SHOW_DELAY_MS = 400;
/** How long the "received" notice stays (it carries a button, so a little longer than a plain message). */
const DONE_MS = 6000;
const FAILED_MS = 4500;

/**
 * A small pill under the status bar while files are being received. Receiving runs in the background and the
 * pill lets touches through, so the app stays in use: this only says that it is happening and how far it is.
 * When a background receive ends, the same pill says so (with 열기), so the start and the end are in one place.
 */
export function ReceivingBanner() {
  const t = useTheme();
  const tr = useTr();
  const insets = useSafeAreaInsets();
  const files = useSyncExternalStore(receiving.subscribe, receiving.getSnapshot);
  const notice = useSyncExternalStore(receiving.subscribe, receiving.getNotice);
  const active = files.length > 0;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => receiving.clearNotice(notice.id), notice.kind === 'done' ? DONE_MS : FAILED_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const first = files[0];
  if (!active && notice) return <NoticePill notice={notice} top={insets.top + 6} />;
  if (!shown || !first) return null;
  const fraction = receivedFraction(files);
  const label = files.length > 1 ? tr('storage.receivingMany', { count: files.length }) : tr('storage.receiving', { name: first.name });
  const percent = fraction === null ? null : Math.round(fraction * 100);
  return (
    <Animated.View entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(160)} pointerEvents="none" style={[styles.wrap, { top: insets.top + 6 }]}>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={label}
        accessibilityValue={percent === null ? undefined : { min: 0, max: 100, now: percent }}
        accessibilityLiveRegion="polite"
        style={[styles.pill, { backgroundColor: t.isDark ? t.colors.surfaceRaised : '#2A2622', borderColor: t.colors.border }]}
      >
        <View style={styles.row}>
          <ActivityIndicator size="small" color="#F3EEE8" />
          <AppText variant="caption" weight="semibold" numberOfLines={1} style={styles.label}>
            {label}
          </AppText>
          {percent === null ? null : (
            <AppText variant="caption" weight="semibold" style={styles.percent}>
              {percent}%
            </AppText>
          )}
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${percent ?? 0}%`, backgroundColor: t.isDark ? t.colors.primary : '#F29A55' }]} />
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { width: 260, maxWidth: '86%', borderRadius: 16, paddingHorizontal: 12, paddingTop: 9, paddingBottom: 8, gap: 7, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { flex: 1, color: '#F3EEE8' },
  percent: { color: '#F3EEE8', fontVariant: ['tabular-nums'] },
  track: { height: 3, borderRadius: 2, backgroundColor: 'rgba(243,238,232,0.22)', overflow: 'hidden' },
  fill: { height: 3, borderRadius: 2 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, width: 300, maxWidth: '90%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10, borderWidth: StyleSheet.hairlineWidth },
});

function NoticePill({ notice, top }: { notice: ReceivedNotice; top: number }) {
  const t = useTheme();
  const tr = useTr();
  const accent = t.isDark ? t.colors.primary : '#F29A55';
  const message =
    notice.kind === 'done' ? tr('errors.fileReceived', { name: notice.name }) : notice.undecryptable ? tr('errors.noFileKey') : tr('errors.fileReceiveFailed');
  return (
    <Animated.View key={notice.id} entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(160)} pointerEvents="box-none" style={[styles.wrap, { top }]}>
      <View
        testID="received-notice"
        accessibilityLiveRegion="polite"
        style={[styles.notice, { backgroundColor: t.isDark ? t.colors.surfaceRaised : '#2A2622', borderColor: t.colors.border }]}
      >
        <Icon name={notice.kind === 'done' ? 'checkmark-circle' : 'alert-circle'} size={18} color={notice.kind === 'done' ? t.tones.success.solid : t.tones.warning.solid} />
        <AppText variant="caption" weight="semibold" numberOfLines={2} style={styles.label}>
          {message}
        </AppText>
        {notice.kind === 'done' ? (
          <Pressable
            testID="received-notice-open"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => {
              receiving.clearNotice(notice.id);
              void shareReceivedFile(notice.uri);
            }}
          >
            <AppText variant="caption" weight="bold" style={{ color: accent }}>
              {tr('common.open')}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}
