import { memo, useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/theme';
import type { ChatAttachment, ChatMessage, ToolCallSummary } from '@/data/ports';
import { AppText, Icon } from '@/ui/primitives';
import { AgentAvatar } from '@/ui/DogAvatar';
import { formatBytes } from '@/native/filePicker';
import { formatTime } from '@/lib/format';
import { MarkdownText } from '@tarry/a2ui-native';
import { SurfaceSlot } from './SurfaceSlot';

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
  return (
    <View accessibilityLabel="답변을 쓰는 중" style={{ flexDirection: 'row', gap: 5, paddingVertical: 8 }}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} index={i} />
      ))}
    </View>
  );
}

export function ToolCallChip({ call }: { call: ToolCallSummary }) {
  const t = useTheme();
  const tone = call.status === 'error' ? t.tones.danger : call.status === 'done' ? t.tones.success : t.tones.info;
  return (
    <View testID="tool-chip" accessibilityLabel={`${call.label} ${call.status === 'running' ? '진행 중' : call.status === 'done' ? '완료' : '실패'}`} style={[styles.toolChip, { backgroundColor: tone.bg, borderColor: tone.border, borderRadius: t.radius.full }]}>
      {call.status === 'running' ? <ActivityIndicator size="small" color={tone.solid} style={{ transform: [{ scale: 0.7 }] }} /> : <Icon name={call.status === 'done' ? 'checkmark-circle' : 'alert-circle'} size={15} color={tone.solid} />}
      <AppText variant="caption" weight="semibold" style={{ color: tone.fg, flexShrink: 1 }} numberOfLines={1}>
        {call.label}
      </AppText>
    </View>
  );
}

function AttachmentView({ a, mine }: { a: ChatAttachment; mine: boolean }) {
  const t = useTheme();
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
          {a.transfer === 'expired' ? '파일 만료됨' : a.transfer === 'uploading' ? '보내는 중...' : formatBytes(a.size)}
        </AppText>
      </View>
    </View>
  );
}

export const MessageBubble = memo(function MessageBubble({ message, agent }: { message: ChatMessage; agent: AgentIdentity }) {
  const t = useTheme();
  const mine = message.role === 'user';
  const streaming = message.status === 'streaming';
  const failed = message.status === 'error' || message.delivery === 'failed';

  return (
    <Animated.View entering={FadeInDown.duration(220)} style={[styles.row, mine ? styles.rowMine : styles.rowAgent]}>
      {!mine ? (
        <View style={{ marginRight: t.spacing.sm, marginTop: 2 }}>
          <AgentAvatar presetId={agent.presetId} imageUrl={agent.imageUrl} size={32} />
        </View>
      ) : null}
      <View style={{ maxWidth: '82%', alignItems: mine ? 'flex-end' : 'flex-start' }}>
        {!mine ? (
          <AppText variant="caption" tone="muted" weight="semibold" style={{ marginBottom: 3, marginLeft: 4 }}>
            {agent.name}
          </AppText>
        ) : null}
        {message.toolCalls.length > 0 ? (
          <View style={{ gap: 6, marginBottom: 6, alignItems: 'flex-start', maxWidth: '100%' }}>
            {message.toolCalls.map((c) => (
              <ToolCallChip key={c.id} call={c} />
            ))}
          </View>
        ) : null}
        {message.content.length > 0 || message.attachments.length > 0 || streaming ? (
          <View
            testID={mine ? 'bubble-user' : 'bubble-agent'}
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
              <AppText selectable style={{ color: t.colors.primaryText }}>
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
          </View>
        ) : null}
        {message.surfaceIds.length > 0 ? <SurfaceSlot surfaceIds={message.surfaceIds} store={message.surfaces ?? null} fallbackText={message.content} /> : null}
        <View style={styles.meta}>
          {mine && message.delivery === 'queued' ? (
            <View testID="queued-indicator" style={styles.metaItem}>
              <Icon name="time-outline" size={12} color={t.tones.warning.solid} />
              <AppText variant="caption" style={{ color: t.tones.warning.fg }}>
                PC를 기다리는 중
              </AppText>
            </View>
          ) : null}
          {failed ? (
            <View style={styles.metaItem}>
              <Icon name="alert-circle" size={12} color={t.tones.danger.solid} />
              <AppText variant="caption" tone="danger">
                전송하지 못했어요
              </AppText>
            </View>
          ) : null}
          {!streaming ? (
            <AppText variant="caption" tone="muted">
              {formatTime(message.createdAt)}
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
  toolChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderWidth: StyleSheet.hairlineWidth },
  file: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, marginBottom: 6 },
  meta: { flexDirection: 'row', gap: 8, marginTop: 3, marginHorizontal: 4, alignItems: 'center' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
});
