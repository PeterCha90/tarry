import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Platform, View, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { router } from 'expo-router';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { agentName, useTr } from '@/i18n';
import { useChat, useCoreStatus, useMessageSearch, useProfile } from '@/data/hooks';
import { setFocusMessage, useActiveConversationId, useAppState } from '@/state/app';
import { haptic } from '@/native/haptics';
import { useTheme } from '@/theme';
import { titleFont } from '@/theme/fonts';
import { AppText, Banner, Chip, IconButton, Screen } from '@/ui/primitives';
import { AGENT_RING, AGENT_SIZE, FloatingAgent } from '@/ui/FloatingAgent';
import { describeActivity } from '@/lib/agentActivity';
import { createGazeSource } from '@/lib/agentEyes';
import { JumpToLatestButton } from '@/features/chat/JumpToLatestButton';
import { Composer } from '@/features/chat/Composer';
import { useMessageEditing } from '@/features/chat/MessageActions';
import { getDraft, setReplyTarget, subscribeDrafts } from '@/features/chat/drafts';
import { ChatTopFade, CHAT_FADE_HEIGHT } from '@/features/chat/ChatTopFade';
import { useSteadyActivity } from '@/features/chat/useSteadyActivity';
import { swipeTarget } from '@/features/chat/swipe';
import { HIGHLIGHT_MS, MessageBubble, type AgentIdentity } from '@/features/chat/MessageBubble';
import type { ChatMessage } from '@/data/ports';
import { ConversationIdContext } from '@/features/chat/SurfaceSlot';
import { useToast } from '@/ui/Toast';

/** How far (in points) the list must be scrolled up before the jump-to-latest button appears. */
const JUMP_THRESHOLD = 300;
/** The avatar's full height (portrait + ring); half of it overlaps the header row. */
const AGENT_FULL = AGENT_SIZE + AGENT_RING * 2;
/** Nudge below the exact half-and-half line, so the face sits a touch lower than the name. */
const AGENT_DROP = 5;

export function ChatTab() {
  const conversationId = useActiveConversationId();
  return (
    <Screen edges={['top']} testID="chat-screen">
      {conversationId ? <ChatView conversationId={conversationId} /> : null}
    </Screen>
  );
}

function ChatView({ conversationId }: { conversationId: string }) {
  const t = useTheme();
  const tr = useTr();
  const suggestions = [tr('chat.suggestion1'), tr('chat.suggestion2'), tr('chat.suggestion3')];
  const toast = useToast();
  const chat = useChat(conversationId);
  const core = useCoreStatus();
  const { agent } = useProfile();
  const { focusMessage } = useAppState();
  const { revealMessage } = useMessageSearch();
  // the floating avatar glances toward the last touch anywhere in the chat
  const gaze = useRef(createGazeSource()).current;
  const onTouch = (e: GestureResponderEvent) => gaze.set({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });

  const agentLabel = agentName(agent.name);
  // 댓글: the bubble the next message comments on lives in the conversation's draft, so it survives a switch and a remount
  const replyToId = useSyncExternalStore(subscribeDrafts, () => getDraft(conversationId).replyToId);
  const startReply = useCallback(
    (m: ChatMessage) => {
      haptic.light();
      setReplyTarget(conversationId, m.id);
    },
    [conversationId],
  );
  const editing = useMessageEditing(chat.editMessage, chat.deleteAttachment, startReply);
  // an edit belongs to the conversation it was started in
  const cancelEdit = editing.cancelEdit;
  useEffect(() => cancelEdit(), [conversationId, cancelEdit]);
  const identity: AgentIdentity = useMemo(() => ({ name: agentLabel, presetId: agent.preset_id }), [agent.preset_id, agentLabel]);
  // what the agent is doing right now: drives the prop inside the avatar and the short line under it
  const activity = useSteadyActivity(useMemo(() => describeActivity(chat.messages), [chat.messages]));
  // the avatar floats over the header's bottom edge, half on the name row and half on the chat
  const [headerHeight, setHeaderHeight] = useState(56);
  // Inverted list: newest first.
  const data = useMemo(() => [...chat.messages].reverse(), [chat.messages]);
  const byId = useMemo(() => new Map(chat.messages.map((m) => [m.id, m])), [chat.messages]);
  const replyOriginal = replyToId ? byId.get(replyToId) : undefined;
  // tapping a quote: bring the original bubble to the middle of the list (inverted, so index follows `data`)
  const jumpToMessage = useCallback(
    (id: string) => {
      const index = data.findIndex((m) => m.id === id);
      if (index >= 0) listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    },
    [data],
  );
  const offline = !core.online;

  // A message picked in the search: bring it to the middle of the list and tint it for a moment. A hit older than what
  // is loaded is fetched first (once per target); if it is still not there after that, we give up and say so.
  const target = focusMessage && focusMessage.conversationId === conversationId ? focusMessage : null;
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const revealing = useRef<string | null>(null);
  useEffect(() => {
    if (!target) return;
    if (data.some((m) => m.id === target.messageId)) {
      // handled: clear the target first so a re-render never jumps again
      setFocusMessage(null);
      revealing.current = null;
      setRevealedId(null);
      haptic.light();
      setHighlightId(target.messageId);
      jumpToMessage(target.messageId);
      return;
    }
    if (revealing.current !== target.messageId) {
      revealing.current = target.messageId;
      void revealMessage(conversationId, target.createdAt).then(() => setRevealedId(target.messageId));
      return;
    }
    if (revealedId === target.messageId) {
      // loaded back to its moment and still absent (deleted, or further back than one load reaches)
      setFocusMessage(null);
      revealing.current = null;
      setRevealedId(null);
      toast.show({ message: tr('conversations.searchGone') });
    }
  }, [target, data, revealedId, conversationId, revealMessage, jumpToMessage, toast, tr]);
  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS + 100);
    return () => clearTimeout(timer);
  }, [highlightId]);
  useEffect(() => setHighlightId(null), [conversationId]);

  // The list is inverted, so offset 0 is the newest message. State changes only when the threshold is crossed,
  // so scrolling does not re-render the screen on every frame.
  const listRef = useRef<FlatList>(null);
  const jumpShown = useRef(false);
  const [showJump, setShowJump] = useState(false);
  const onListScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const far = e.nativeEvent.contentOffset.y > JUMP_THRESHOLD;
    if (far === jumpShown.current) return;
    jumpShown.current = far;
    setShowJump(far);
  }, []);
  // another conversation opens at its newest message (the list below is keyed by conversation), so the button starts hidden
  useEffect(() => {
    jumpShown.current = false;
    setShowJump(false);
  }, [conversationId]);

  // swipe left anywhere in the chat -> the conversation drawer slides in from the right (swipe right or a tap on
  // the blurred strip closes it). Vertical drags fail fast so the message list keeps scrolling normally.
  const openList = usePanGesture({
    testID: 'chat-swipe',
    activeOffsetX: -24,
    failOffsetX: 24,
    failOffsetY: [-14, 14],
    runOnJS: true,
    onDeactivate: (e) => {
      if (!e.canceled && swipeTarget(e) === 'conversations') router.push('/conversations');
    },
  });

  return (
    <ConversationIdContext.Provider value={conversationId}>
    {/* The keyboard view stays the screen's direct child: it works out how far to lift from its own position in
        its parent, and inside the gesture wrapper that position reads 0, so the composer ended up behind the keyboard.
        It is the keyboard-controller one, not React Native's: that one only moves once the keyboard has finished,
        so dragging the keyboard down left a gap under the composer. This one follows it frame by frame. */}
    <KeyboardAvoidingView testID="chat-keyboard" style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <GestureDetector gesture={openList}>
    <View testID="chat-swipe-area" collapsable={false} style={{ flex: 1 }} onTouchStart={onTouch} onTouchMove={onTouch}>
      <View
        onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: t.spacing.lg, paddingTop: 2, paddingBottom: t.spacing.sm }}
      >
        <View style={{ flex: 1 }}>
          {/* the agent's name stops short of the avatar in the middle of the row */}
          <AppText variant="h4" numberOfLines={1} testID="chat-title" style={{ fontFamily: titleFont(agentLabel), maxWidth: '50%', paddingRight: AGENT_FULL / 2 - 8 }}>
            {agentLabel}
          </AppText>
        </View>
        <IconButton name="albums-outline" label={tr('chat.conversations')} onPress={() => router.push('/conversations')} testID="conversations-button" />
      </View>

      {offline ? (
        <View style={{ paddingHorizontal: t.spacing.lg, paddingTop: AGENT_FULL / 2 + AGENT_DROP + t.spacing.xs, paddingBottom: t.spacing.sm }}>
          <Banner
            tone="warning"
            icon="cloud-offline-outline"
            // AI is on, so there is a Core PC even while the device list has not been read (airplane mode)
            text={tr('chat.bannerOffline', { queue: core.queueLength > 0 ? tr('chat.bannerQueue', { count: core.queueLength }) : '' })}
          />
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
      <FlatList
        key={conversationId}
        ref={listRef}
        onScroll={onListScroll}
        scrollEventThrottle={16}
        testID="message-list"
        data={data}
        inverted
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => (
          <MessageBubble
            message={item}
            agent={identity}
            onEdit={editing.onEdit}
            onFileMenu={editing.onFileMenu}
            onCancelUpload={(m) => chat.cancelSend(m.id)}
            onReply={startReply}
            onAgentMenu={editing.onAgentMenu}
            onQuotePress={jumpToMessage}
            replyOriginal={item.replyToId ? byId.get(item.replyToId) : undefined}
            highlighted={item.id === highlightId}
          />
        )}
        // a bubble far off screen has no measured height yet: scroll to roughly where it is, then try again once it is rendered
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 120);
        }}
        contentContainerStyle={{ paddingVertical: t.spacing.md, flexGrow: 1 }}
        // inverted: the footer is the visual top, so the oldest message can scroll clear of the fade band
        ListFooterComponent={data.length > 0 ? <View style={{ height: CHAT_FADE_HEIGHT - t.spacing.md }} /> : undefined}
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={{ transform: [{ scaleY: -1 }], flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl, gap: t.spacing.md }}>
            <AppText variant="h3">{tr('chat.emptyTitle')}</AppText>
            <View style={{ gap: t.spacing.sm, alignItems: 'center' }}>
              {suggestions.map((s) => (
                <Chip key={s} label={s} onPress={() => void chat.send(s)} />
              ))}
            </View>
          </View>
        }
      />
      <ChatTopFade />
      <JumpToLatestButton visible={showJump} onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })} />
      </View>
      {/* over the header and the list, so it straddles the name row */}
      <FloatingAgent name={agentLabel} presetId={agent.preset_id} gaze={gaze} activity={activity} top={headerHeight - AGENT_FULL / 2 + AGENT_DROP} />

      <Composer
        key={conversationId}
        draftKey={conversationId}
        replyTo={replyToId ? { id: replyToId, name: replyOriginal?.role === 'user' ? null : agentLabel, text: replyOriginal?.content ?? null } : null}
        slashCatalog={core.agentCatalog}
        editing={editing.editTarget ? { id: editing.editTarget.id, text: editing.editTarget.content, note: tr('chat.editNote', { name: agentLabel }) } : null}
        onSaveEdit={editing.saveEdit}
        onCancelEdit={editing.cancelEdit}
        onSend={async (text, attachments, replyTo) => {
          const res = await chat.send(text, { attachments, ...(replyTo ? { replyToId: replyTo } : {}), engine: core.engine ?? undefined });
          // a cancelled upload is the user's own choice: no toast (the typed text is not put back, like after a failure)
          if (!res.ok && !res.cancelled) toast.show({ message: res.error, tone: 'danger' });
        }}
      />
      {editing.element}
    </View>
    </GestureDetector>
    </KeyboardAvoidingView>
    </ConversationIdContext.Provider>
  );
}
