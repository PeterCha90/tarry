import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeInDown, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import type { ChatAttachment, ChatMessage, ToolCallSummary } from '@/data/ports';
import { AppText, Icon } from '@/ui/primitives';
import { formatBytes } from '@/native/filePicker';
import { formatTime } from '@/lib/format';
import { describeWorkSteps } from '@/lib/workSteps';
import { MarkdownText } from '@tarry/a2ui-native';
import { SurfaceSlot } from './SurfaceSlot';
import { canEditMessage } from './MessageActions';

export interface AgentIdentity {
  name: string;
  presetId: string | null;
  imageUrl: string | null;
}

function Dot({ index }: { index: number }) {
  const t = useTheme();
  const o = useSharedValue(0.3);
  useEffect(() => {
    o.value = withDelay(index * 150, withRepeat(withSequence(withTiming(1, { duration: 400 }), withTiming(0.3, { duration: 400 })), -1));
  }, [index, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.colors.textMuted }, style]} />;
}

export function TypingDots() {
  const tr = useTr();
  return (
    <View accessibilityLabel={tr('chat.typing')} style={{ flexDirection: 'row', gap: 5, paddingVertical: 8 }}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} index={i} />
      ))}
    </View>
  );
}

function StepDot({ status }: { status: ToolCallSummary['status'] }) {
  const t = useTheme();
  if (status === 'running') return <ActivityIndicator size="small" color={t.tones.info.solid} style={{ transform: [{ scale: 0.6 }], width: 12, height: 12 }} />;
  const color = status === 'error' ? t.tones.danger.solid : t.colors.textMuted;
  return <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color, marginHorizontal: 2.5 }} />;
}

/** Quiet single line while the agent is still working and has not started answering */
export function WorkingLine({ label }: { label: string }) {
  return (
    <View testID="working-line" accessibilityLiveRegion="polite" style={styles.workLine}>
      <ActivityIndicator size="small" style={{ transform: [{ scale: 0.7 }] }} />
      <AppText variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
    </View>
  );
}

/** Collapsed row under the final answer; expands to one line per step */
export function WorkStepsAccordion({ calls, label, errors, defaultOpen }: { calls: ToolCallSummary[]; label: string; errors: number; defaultOpen: boolean }) {
  const t = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Animated.View layout={LinearTransition.duration(180)} style={{ marginTop: 6, alignSelf: 'stretch' }}>
      <Pressable
        testID="work-steps-toggle"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        hitSlop={6}
        style={styles.workToggle}
      >
        <AppText variant="caption" tone={errors > 0 ? 'danger' : 'muted'} weight="semibold">
          {label}
        </AppText>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={13} color={t.colors.textMuted} />
      </Pressable>
      {open ? (
        <Animated.View testID="work-steps-list" entering={FadeInDown.duration(160)} exiting={FadeOut.duration(120)} style={styles.workList}>
          {calls.map((c) => (
            <View key={c.id} testID="work-step" style={styles.workStep}>
              <StepDot status={c.status} />
              <AppText variant="caption" tone={c.status === 'error' ? 'danger' : 'muted'} numberOfLines={1} style={{ flexShrink: 1 }}>
                {c.label}
              </AppText>
            </View>
          ))}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

function AttachmentView({ a, mine }: { a: ChatAttachment; mine: boolean }) {
  const t = useTheme();
  const tr = useTr();
  if (a.kind === 'image' && a.uri) {
    return <Image source={{ uri: a.uri }} style={{ width: 200, height: 150, borderRadius: t.radius.md, marginBottom: 6 }} contentFit="cover" accessibilityLabel={a.name} />;
  }
  return (
    <View style={[styles.file, { backgroundColor: mine ? 'rgba(255,255,255,0.22)' : t.colors.surfaceSunken, borderRadius: t.radius.md }]}>
      <Icon name="document-outline" size={20} color={mine ? t.colors.primaryText : t.colors.textMuted} />
      <View style={{ flexShrink: 1 }}>
        <AppText variant="label" numberOfLines={1} style={{ color: mine ? t.colors.primaryText : t.colors.text }}>
          {a.name}
        </AppText>
        <AppText variant="caption" style={{ color: mine ? t.colors.primaryText : t.colors.textMuted, opacity: 0.85 }}>
          {a.transfer === 'expired' ? tr('chat.fileExpired') : a.transfer === 'uploading' ? tr('chat.uploading') : formatBytes(a.size)}
        </AppText>
      </View>
    </View>
  );
}

export const MessageBubble = memo(function MessageBubble({ message, agent, onEdit }: { message: ChatMessage; agent: AgentIdentity; onEdit?: (m: ChatMessage) => void }) {
  const t = useTheme();
  const tr = useTr();
  const mine = message.role === 'user';
  const streaming = message.status === 'streaming';
  const steps = mine ? null : describeWorkSteps(message);
  const failed = message.status === 'error' || message.delivery === 'failed';
  const editable = onEdit !== undefined && canEditMessage(message);
  const editProps = editable
    ? {
        onLongPress: () => onEdit(message),
        accessibilityHint: tr('chat.longPressEdit'),
        accessibilityActions: [{ name: 'edit', label: tr('chat.edit') }],
        onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
          if (e.nativeEvent.actionName === 'edit') onEdit(message);
        },
      }
    : null;

  return (
    <Animated.View entering={FadeInDown.duration(220)} style={[styles.row, mine ? styles.rowMine : styles.rowAgent]}>
      <View style={{ maxWidth: '86%', alignItems: mine ? 'flex-end' : 'flex-start' }}>
        {!mine ? (
          <AppText variant="caption" tone="muted" weight="semibold" style={{ marginBottom: 3, marginLeft: 4 }}>
            {agent.name}
          </AppText>
        ) : null}
        {steps?.mode === 'live' ? <WorkingLine label={steps.liveLabel} /> : null}
        {message.content.length > 0 || message.attachments.length > 0 || streaming ? (
          <Pressable
            testID={mine ? 'bubble-user' : 'bubble-agent'}
            disabled={!editProps}
            {...editProps}
            style={[
              styles.bubble,
              {
                backgroundColor: mine ? t.colors.primary : t.colors.surface,
                borderColor: mine ? t.colors.primary : t.colors.border,
                borderRadius: t.radius.lg,
                borderBottomRightRadius: mine ? 4 : t.radius.lg,
                borderBottomLeftRadius: mine ? t.radius.lg : 4,
              },
            ]}
          >
            {message.attachments.map((a) => (
              <AttachmentView key={a.id} a={a} mine={mine} />
            ))}
            {message.content.length > 0 && mine ? (
              <AppText selectable={!editable} style={{ color: t.colors.primaryText }}>
                {message.content}
              </AppText>
            ) : message.content.length > 0 ? (
              // agent replies are Markdown
              <View>
                <MarkdownText content={message.content} />
                {streaming ? <AppText tone="primary">▍</AppText> : null}
              </View>
            ) : streaming && message.attachments.length === 0 ? (
              <TypingDots />
            ) : null}
          </Pressable>
        ) : null}
        {steps?.mode === 'accordion' ? <WorkStepsAccordion calls={message.toolCalls} label={steps.label} errors={steps.errors} defaultOpen={steps.defaultOpen} /> : null}
        {message.surfaceIds.length > 0 ? <SurfaceSlot surfaceIds={message.surfaceIds} store={message.surfaces ?? null} fallbackText={message.content} /> : null}
        <View style={styles.meta}>
          {mine && message.delivery === 'queued' ? (
            <View testID="queued-indicator" style={styles.metaItem}>
              <Icon name="time-outline" size={12} color={t.tones.warning.solid} />
              <AppText variant="caption" style={{ color: t.tones.warning.fg }}>
                {tr('chat.waitingPc')}
              </AppText>
            </View>
          ) : null}
          {failed ? (
            <View style={styles.metaItem}>
              <Icon name="alert-circle" size={12} color={t.tones.danger.solid} />
              <AppText variant="caption" tone="danger">
                {tr('chat.sendFailed')}
              </AppText>
            </View>
          ) : null}
          {!streaming ? (
            <AppText variant="caption" tone="muted">
              {formatTime(message.createdAt)}
            </AppText>
          ) : null}
          {mine && message.editedAt ? (
            <AppText variant="caption" tone="muted">
              {tr('chat.edited')}
            </AppText>
          ) : null}
        </View>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingHorizontal: 16, marginVertical: 5 },
  rowMine: { justifyContent: 'flex-end' },
  rowAgent: { justifyContent: 'flex-start' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderWidth: StyleSheet.hairlineWidth },
  workLine: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4, marginLeft: 2, maxWidth: '100%' },
  workToggle: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 4, paddingVertical: 2, alignSelf: 'flex-start' },
  workList: { marginLeft: 4, marginTop: 2, gap: 3 },
  workStep: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, marginBottom: 6 },
  meta: { flexDirection: 'row', gap: 8, marginTop: 3, marginHorizontal: 4, alignItems: 'center' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
});
