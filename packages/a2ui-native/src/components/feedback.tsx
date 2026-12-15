import { memo, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Text, View } from 'react-native';
import { radius, spacing } from '@tarry/shared/tokens';
import { useDyn } from '../context.js';
import { formatClock, parseDateLike } from '../format.js';
import { useNow } from '../hooks.js';
import { RenderChild } from '../node.js';
import { textStyle, themedStyles, toneColors, sans } from '../theme.js';
import type { NodeProps } from '../types.js';
import { IconGlyph, Sheet, Touch } from '../ui.js';
import { useI18n } from '../i18n.js';

const TONE_ICON = { neutral: 'info', info: 'info', success: 'success', warning: 'warning', danger: 'error' } as const;

const useStyles = themedStyles((t) => ({
  banner: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  bannerTitle: textStyle(t, 'body', { fontFamily: sans.semibold }),
  bannerBody: textStyle(t, 'label'),
  label: textStyle(t, 'label', { color: t.colors.textMuted }),
  barTrack: { height: 8, borderRadius: 4, backgroundColor: t.colors.surfaceSunken, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: t.colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dot: { width: 10, height: 10, borderRadius: 5 },
  timer: textStyle(t, 'h3', { fontFamily: sans.semibold, fontVariant: ['tabular-nums'] }),
  stepCircle: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  stepLine: { width: 2, height: 14, marginLeft: 10, backgroundColor: t.colors.border },
  tipBody: textStyle(t, 'body', { paddingBottom: spacing.lg }),
  tipButton: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceSunken },
}));

export const Banner = memo(function Banner({ c, depth }: NodeProps<'Banner'>) {
  const { t, s } = useStyles();
  const tone = toneColors(t, c.tone);
  return (
    <View style={[s.banner, { backgroundColor: tone.bg, borderColor: tone.border }]}>
      <IconGlyph name={TONE_ICON[c.tone]} size={18} color={tone.solid} />
      <View style={{ flex: 1, gap: spacing.xs }}>
        <Text style={[s.bannerTitle, { color: tone.fg }]} accessibilityRole={c.tone === 'warning' || c.tone === 'danger' ? 'alert' : undefined}>
          {c.title}
        </Text>
        {c.body ? <Text style={[s.bannerBody, { color: tone.fg }]}>{c.body}</Text> : null}
        <RenderChild id={c.action} depth={depth} />
      </View>
    </View>
  );
});

export const ProgressBar = memo(function ProgressBar({ c }: NodeProps<'ProgressBar'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const raw = useDyn<unknown>(c.value);
  const value = Math.min(100, Math.max(0, typeof raw === 'number' && Number.isFinite(raw) ? raw : 0));
  return (
    <View
      style={{ gap: spacing.xs }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={c.label ?? tx.progress}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value) }}
    >
      {c.label ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={s.label}>{c.label}</Text>
          <Text style={s.label}>{`${Math.round(value)}%`}</Text>
        </View>
      ) : null}
      <View style={s.barTrack}>
        <View style={[s.barFill, { width: `${value}%` }]} />
      </View>
    </View>
  );
});

export const Spinner = memo(function Spinner({ c }: NodeProps<'Spinner'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  return (
    <View style={s.row} accessible accessibilityRole="progressbar" accessibilityLabel={c.label ?? tx.loading}>
      <ActivityIndicator color={t.colors.primary} />
      {c.label ? <Text style={s.label}>{c.label}</Text> : null}
    </View>
  );
});

export const Skeleton = memo(function Skeleton({ c }: NodeProps<'Skeleton'>) {
  const { tx } = useI18n();
  const { t } = useStyles();
  const opacity = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  const lines = c.lines ?? 3;
  return (
    <Animated.View style={{ gap: spacing.sm, opacity }} accessible accessibilityLabel={tx.loading} accessibilityRole="progressbar">
      {Array.from({ length: lines }, (_, i) => (
        <View
          key={i}
          style={{
            height: 14,
            borderRadius: 7,
            backgroundColor: t.colors.surfaceSunken,
            width: i === lines - 1 && lines > 1 ? '60%' : '100%',
          }}
        />
      ))}
    </Animated.View>
  );
});


export const StatusDot = memo(function StatusDot({ c }: NodeProps<'StatusDot'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  return (
    <View style={s.row} accessible accessibilityLabel={`${c.label}, ${tx[c.status]}`}>
      <View style={[s.dot, { backgroundColor: t.status[c.status] }]} />
      <Text style={textStyle(t, 'label')}>{c.label}</Text>
    </View>
  );
});

export const Timer = memo(function Timer({ c }: NodeProps<'Timer'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const now = useNow(1000);
  const target = parseDateLike(c.until ?? c.since);
  if (!target) return <Text style={s.label}>{c.until ?? c.since ?? ''}</Text>;
  const counting = c.until !== undefined;
  const seconds = counting ? (target.getTime() - now.getTime()) / 1000 : (now.getTime() - target.getTime()) / 1000;
  const done = counting && seconds <= 0;
  const clock = formatClock(seconds);
  return (
    <View accessible accessibilityRole="timer" accessibilityLabel={`${counting ? tx.remainingTime : tx.elapsedTime} ${clock}`}>
      <Text style={s.label}>{counting ? (done ? tx.timerFinished : tx.remainingTime) : tx.elapsedTime}</Text>
      <Text style={s.timer}>{clock}</Text>
    </View>
  );
});

const STEP_LABEL = { done: 'stepDone', current: 'stepCurrent', todo: 'stepTodo' } as const;

export const Stepper = memo(function Stepper({ c }: NodeProps<'Stepper'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  return (
    <View accessibilityRole="list">
      {c.steps.map((step, i) => {
        const color =
          step.state === 'done' ? t.tones.success.solid : step.state === 'current' ? t.colors.primary : t.colors.borderStrong;
        return (
          <View key={`${i}-${step.label}`}>
            {i > 0 ? <View style={[s.stepLine, step.state !== 'todo' ? { backgroundColor: color } : null]} /> : null}
            <View style={s.row} accessible accessibilityLabel={tx.stepLabel(i + 1, step.label, tx[STEP_LABEL[step.state]])}>
              <View
                style={[
                  s.stepCircle,
                  { borderColor: color, backgroundColor: step.state === 'done' ? color : 'transparent' },
                ]}
              >
                {step.state === 'done' ? (
                  <IconGlyph name="check" size={12} color={t.colors.textInverse} />
                ) : step.state === 'current' ? (
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
                ) : null}
              </View>
              <Text
                style={textStyle(t, 'body', {
                  fontFamily: step.state === 'current' ? sans.semibold : sans.regular,
                  color: step.state === 'todo' ? t.colors.textMuted : t.colors.text,
                  flex: 1,
                })}
              >
                {step.label}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
});

/** Reduced: tooltip hover does not exist on touch, so the text opens in a bottom sheet. */
export const InfoTip = memo(function InfoTip({ c }: NodeProps<'InfoTip'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Touch onPress={() => setOpen(true)} label={tx.showHelp} style={s.tipButton} hitSlop={12}>
        <IconGlyph name="help" size={13} color={t.colors.textMuted} />
      </Touch>
      <Sheet visible={open} onClose={() => setOpen(false)} title={tx.help}>
        <Text style={s.tipBody}>{c.text}</Text>
      </Sheet>
    </>
  );
});
