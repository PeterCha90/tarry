import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import type { ChatAttachment, ChatMessage, ToolCallSummary } from '@/data/ports';
import { AppText, Icon } from '@/ui/primitives';
import { formatBytes } from '@/native/filePicker';
import { attachmentIcon, useOpenAttachment } from '@/native/openAttachment';
import { useImagePreview } from '@/native/imagePreview';
import { copyText } from '@/native/clipboard';
import { haptic } from '@/native/haptics';
import { useToast } from '@/ui/Toast';
import { formatTime } from '@/lib/format';
import { describeWorkSteps } from '@/lib/workSteps';
import { MarkdownText } from '@tarry/a2ui-native';
import { SurfaceSlot } from './SurfaceSlot';
import { PictureThumb } from './PictureThumb';
import { canDeleteAttachment, canEditMessage, canReplyTo } from './MessageActions';

export interface AgentIdentity {
  name: string;
  presetId: string | null;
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

/**
 * One file of a message. `bare` = a file-only note: drawn as its own card instead of inside the orange bubble.
 * Long press opens the delete menu (`onLongPress`) for the user's own files.
 */
function AttachmentView({ a, mine, bare = false, onLongPress }: { a: ChatAttachment; mine: boolean; bare?: boolean; onLongPress?: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const open = useOpenAttachment();
  const win = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  // a definite width lets a long name fill the row before it ellipsizes (percent widths collapse it to minWidth)
  const maxWidth = Math.round(win.width * BUBBLE_MAX) - 32 - (bare ? 0 : 28);
  const preview = useImagePreview(a);
  const [broken, setBroken] = useState(false);
  if (preview.status !== 'none' && !broken) {
    return <PictureThumb a={a} uri={preview.status === 'ready' ? preview.uri : null} maxWidth={maxWidth} bare={bare} onLongPress={onLongPress} onBroken={() => setBroken(true)} />;
  }
  const onOrange = mine && !bare;
  const fg = onOrange ? t.colors.primaryText : t.colors.text;
  const muted = onOrange ? t.colors.primaryText : t.colors.textMuted;
  const expired = a.transfer === 'expired';
  const canOpen = (open !== null || a.uri !== null) && a.transfer !== 'uploading';
  const onPress = async () => {
    if (!open || busy) return;
    setBusy(true);
    try {
      await open(a);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Pressable
      testID={`attachment-${a.id}`}
      accessibilityRole="button"
      accessibilityLabel={a.name}
      accessibilityHint={[canOpen && !expired ? tr('chat.openFile') : null, onLongPress ? tr('chat.longPressFile') : null].filter(Boolean).join(', ') || undefined}
      disabled={!canOpen && !onLongPress}
      onPress={canOpen ? () => void onPress() : undefined}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.file,
        bare
          ? { backgroundColor: t.colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border, marginBottom: 0 }
          : { backgroundColor: onOrange ? 'rgba(255,255,255,0.22)' : t.colors.surfaceSunken },
        { maxWidth, borderRadius: t.radius.md, opacity: expired ? 0.6 : pressed ? 0.75 : 1 },
      ]}
    >
      <View style={[styles.fileIcon, { backgroundColor: onOrange ? 'rgba(255,255,255,0.22)' : bare ? t.colors.surfaceSunken : t.colors.surface, borderRadius: t.radius.sm }]}>
        {busy ? <ActivityIndicator size="small" color={muted} /> : <Icon name={attachmentIcon(a.mimeType, a.name)} size={18} color={muted} />}
      </View>
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <AppText variant="label" weight="semibold" numberOfLines={1} style={{ color: fg }}>
          {a.name}
        </AppText>
        <AppText variant="caption" style={{ color: muted, opacity: 0.85 }}>
          {expired ? tr('chat.fileExpired') : a.transfer === 'uploading' ? tr('chat.uploading') : formatBytes(a.size)}
        </AppText>
      </View>
      {canOpen && !expired ? <Icon name="download-outline" size={16} color={muted} /> : null}
    </Pressable>
  );
}

/** The 댓글 quote above a user's text: who it quotes and one or two lines of it; tap goes to the original when it is loaded. */
function ReplyQuote({ original, agentName, onPress }: { original: ChatMessage | undefined; agentName: string; onPress?: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const text = original?.content.trim().replace(/\s+/g, ' ');
  // the quoted bubble may be the user's own
  const who = original?.role === 'user' ? tr('chat.replyMe') : agentName;
  return (
    <Pressable
      testID="reply-quote"
      accessibilityRole={original && onPress ? 'button' : undefined}
      accessibilityLabel={original ? `${who}: ${text}` : tr('chat.replyOriginal')}
      accessibilityHint={original && onPress ? tr('chat.replyJump') : undefined}
      disabled={!original || !onPress}
      onPress={onPress}
      style={[styles.quote, { borderRadius: t.radius.md }]}
    >
      <AppText variant="caption" weight="semibold" numberOfLines={1} style={{ color: t.colors.primaryText }}>
        {original ? who : tr('chat.replyOriginal')}
      </AppText>
      {text ? (
        <AppText variant="caption" numberOfLines={2} style={{ color: t.colors.primaryText, opacity: 0.85 }}>
          {text}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/** How long the check stays after a copy. */
const COPIED_MS = 1500;

/**
 * Copies an answer's text (the Markdown as the agent wrote it). It sits with the comment button on the bubble's
 * own top line (see `styles.actions`).
 */
function CopyButton({ text }: { text: string }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);
  const onPress = async () => {
    if (await copyText(text)) {
      haptic.light();
      setCopied(true);
    } else {
      toast.show({ message: tr('chat.copyFailed'), tone: 'danger' });
    }
  };
  return (
    <Pressable
      testID="copy-button"
      accessibilityRole="button"
      accessibilityLabel={copied ? tr('chat.copied') : tr('chat.copyAnswer')}
      onPress={() => void onPress()}
      hitSlop={{ top: 8, bottom: 6, right: 10 }}
      style={({ pressed }) => [styles.action, { opacity: pressed ? 0.5 : 1 }]}
    >
      <Icon name={copied ? 'checkmark' : 'copy-outline'} size={15} color={copied ? t.tones.success.solid : t.colors.textMuted} />
    </Pressable>
  );
}

/** How long the tint of a message found by search stays (fade in, hold, fade out). */
export const HIGHLIGHT_MS = 1600;

/**
 * A tint over the row of a message the user just came to from the search. Opacity only, on the UI thread; with
 * reduced motion it is a plain tint that is removed when the time is up. Mounted only while it should show.
 */
function SearchFlash() {
  const t = useTheme();
  const reduced = useReducedMotion();
  const o = useSharedValue(reduced ? 0.22 : 0);
  useEffect(() => {
    o.value = reduced
      ? withDelay(HIGHLIGHT_MS, withTiming(0, { duration: 0 }))
      : withSequence(withTiming(0.28, { duration: 160 }), withDelay(HIGHLIGHT_MS - 160 - 480, withTiming(0.28, { duration: 0 })), withTiming(0, { duration: 480 }));
  }, [o, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View testID="search-highlight" pointerEvents="none" style={[styles.flash, { backgroundColor: t.colors.primary, borderRadius: t.radius.lg }, style]} />;
}

export const MessageBubble = memo(function MessageBubble({
  message,
  agent,
  onEdit,
  onFileMenu,
  onReply,
  onAgentMenu,
  replyOriginal,
  onQuotePress,
  highlighted = false,
}: {
  message: ChatMessage;
  agent: AgentIdentity;
  onEdit?: (m: ChatMessage) => void;
  onFileMenu?: (m: ChatMessage, a: ChatAttachment) => void;
  /** Start a comment (댓글) on this agent bubble. */
  onReply?: (m: ChatMessage) => void;
  /** Long press on an agent bubble: the menu that holds the comment action. */
  onAgentMenu?: (m: ChatMessage) => void;
  /** For a user message that comments on another: that message, when it is loaded. */
  replyOriginal?: ChatMessage | undefined;
  onQuotePress?: (id: string) => void;
  /** Tint this message for a moment: it is the one the search brought the user to. */
  highlighted?: boolean;
}) {
  const t = useTheme();
  const tr = useTr();
  const mine = message.role === 'user';
  const streaming = message.status === 'streaming';
  const steps = mine ? null : describeWorkSteps(message);
  const failed = message.status === 'error' || message.delivery === 'failed';
  const editable = onEdit !== undefined && canEditMessage(message);
  // files with no text: no orange bubble, the file cards stand on their own
  // (a comment keeps its bubble even without text: the quote needs somewhere to sit)
  const filesOnly = mine && message.content.trim().length === 0 && message.attachments.length > 0 && !message.replyToId;
  const fileLongPress = (a: ChatAttachment) => (onFileMenu && canDeleteAttachment(message, a) ? () => onFileMenu(message, a) : undefined);
  const replyable = onReply !== undefined && canReplyTo(message);
  const editProps = editable
    ? {
        onLongPress: () => onEdit(message),
        accessibilityHint: tr('chat.longPressEdit'),
        accessibilityActions: [{ name: 'edit', label: tr('chat.edit') }],
        onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
          if (e.nativeEvent.actionName === 'edit') onEdit(message);
        },
      }
    : replyable && onAgentMenu
      ? {
          onLongPress: () => onAgentMenu(message),
          accessibilityActions: [{ name: 'reply', label: tr('chat.replyAction') }],
          onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
            if (e.nativeEvent.actionName === 'reply') onReply(message);
          },
        }
      : null;
  const quoted = mine && message.replyToId ? message.replyToId : null;
  const hasText = message.content.trim().length > 0;
  const copyable = !mine && !streaming && hasText;
  // The top line of the bubble holds the comment and copy buttons. Its place is kept from the first word on (dimmed,
  // not pressable, while the answer is being written or the message is not stored yet), so nothing jumps afterwards.
  const replySlot = onReply !== undefined && hasText && message.status !== 'error' && message.delivery !== 'failed';
  const copySlot = !mine && hasText;
  const actionColor = mine ? t.colors.primaryText : t.colors.textMuted;

  return (
    <Animated.View entering={FadeInDown.duration(220)} style={[styles.row, mine ? styles.rowMine : styles.rowAgent]}>
      {highlighted ? <SearchFlash /> : null}
      <View style={{ maxWidth: `${BUBBLE_MAX * 100}%`, alignItems: mine ? 'flex-end' : 'flex-start' }}>
        {!mine ? (
          <AppText variant="caption" tone="muted" weight="semibold" style={{ marginBottom: 3, marginLeft: 4 }}>
            {agent.name}
          </AppText>
        ) : null}
        {filesOnly ? (
          <View testID="files-only" style={{ gap: 6, alignItems: 'flex-end', maxWidth: '100%' }}>
            {message.attachments.map((a) => (
              <AttachmentView key={a.id} a={a} mine bare onLongPress={fileLongPress(a)} />
            ))}
          </View>
        ) : message.content.length > 0 || message.attachments.length > 0 || streaming ? (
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
            {replySlot || copySlot ? (
              <View style={styles.actions}>
                {!replySlot ? null : replyable ? (
                  <Pressable
                    testID={mine ? 'reply-button-mine' : 'reply-button'}
                    accessibilityRole="button"
                    accessibilityLabel={mine ? tr('chat.replyActionMine') : tr('chat.replyAction')}
                    onPress={() => onReply(message)}
                    hitSlop={{ top: 8, bottom: 6, left: 8, ...(copySlot ? {} : { right: 10 }) }}
                    style={({ pressed }) => [styles.action, { opacity: pressed ? 0.5 : mine ? 0.9 : 1 }]}
                  >
                    <Icon name="chatbubble-outline" size={15} color={actionColor} />
                  </Pressable>
                ) : (
                  <View style={[styles.action, styles.actionOff]}>
                    <Icon name="chatbubble-outline" size={15} color={actionColor} />
                  </View>
                )}
                {!copySlot ? null : copyable ? (
                  <CopyButton text={message.content} />
                ) : (
                  <View style={[styles.action, styles.actionOff]}>
                    <Icon name="copy-outline" size={15} color={actionColor} />
                  </View>
                )}
              </View>
            ) : null}
            {quoted ? <ReplyQuote original={replyOriginal} agentName={agent.name} {...(onQuotePress && replyOriginal ? { onPress: () => onQuotePress(quoted) } : {})} /> : null}
            {message.attachments.map((a) => (
              <AttachmentView key={a.id} a={a} mine={mine} onLongPress={fileLongPress(a)} />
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

/** Share of the screen a message column may take; the rest is the margin on the other side. */
const BUBBLE_MAX = 0.82;

const styles = StyleSheet.create({
  flash: { position: 'absolute', left: 8, right: 8, top: -3, bottom: -3 },
  row: { flexDirection: 'row', paddingHorizontal: 16, marginVertical: 5 },
  rowMine: { justifyContent: 'flex-end' },
  rowAgent: { justifyContent: 'flex-start' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderWidth: StyleSheet.hairlineWidth },
  workToggle: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 4, paddingVertical: 2, alignSelf: 'flex-start' },
  workList: { marginLeft: 4, marginTop: 2, gap: 3 },
  workStep: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, paddingRight: 12, marginBottom: 6, minWidth: 180 },
  quote: { backgroundColor: 'rgba(255,255,255,0.22)', paddingHorizontal: 10, paddingVertical: 6, marginBottom: 6, alignSelf: 'stretch' },
  fileIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  meta: { flexDirection: 'row', gap: 8, marginTop: 3, marginHorizontal: 4, alignItems: 'center' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  // comment and copy: the bubble's own top line, at the right. Pulled a little into the bubble's padding so the
  // icons sit near the corner; they stay inside the bubble, so they take touches.
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignSelf: 'stretch', marginTop: -4, marginRight: -6, marginBottom: 2 },
  action: { width: 28, height: 24, alignItems: 'center', justifyContent: 'center' },
  actionOff: { opacity: 0.35 },
});
