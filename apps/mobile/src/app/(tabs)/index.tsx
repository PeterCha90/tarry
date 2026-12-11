import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Platform, View, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { router } from 'expo-router';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { agentName, useTr } from '@/i18n';
import { useChat, useConversations, useCoreStatus, useMessageSearch, useProfile } from '@/data/hooks';
import { latestChatId, setActiveConversation, setFocusMessage, useActiveConversationId, useAppState } from '@/state/app';
import { haptic } from '@/native/haptics';
import { useTheme } from '@/theme';
import { titleFont } from '@/theme/fonts';
import { AppText, Banner, Chip, Icon, IconButton, Screen } from '@/ui/primitives';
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
import { Segmented } from '@/ui/Segmented';
import { StorageView } from '@/features/storage/StorageView';
import { NotepadView } from '@/features/notepad/NotepadView';

/** How far (in points) the list must be scrolled up before the jump-to-latest button appears. */
const JUMP_THRESHOLD = 300;
/** Wider than any screen: a sideways limit the finger cannot reach. */
const SWIPE_NO_LIMIT = 100_000;
// 보관소 -> chat: how far the screen moves while it fades, how long it takes to leave and to come in
const SWIPE_SHIFT = 36;
const SWIPE_OUT_MS = 110;
// the switch starts a little before the 보관소 has fully gone: by then it is too faint to see, and the wait is shorter
const SWIPE_SWITCH_MS = 70;
const SWIPE_IN_MS = 220;
const SWIPE_EASE = Easing.bezier(0.23, 1, 0.32, 1);
/** The avatar's full height (portrait + ring); half of it overlaps the header row. */
const AGENT_FULL = AGENT_SIZE + AGENT_RING * 2;
/** Nudge below the exact half-and-half line, so the face sits a touch lower than the name. */
const AGENT_DROP = 5;

export default function ChatTab() {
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
  const { conversations, ensureConversation } = useConversations();
  const { lastChatId, focusMessage } = useAppState();
  const { revealMessage } = useMessageSearch();
  // 보관소 (notes-to-self): no agent, no engine, no offline queue
  const isNotes = conversations.find((c) => c.id === conversationId)?.kind === 'notes';
  // the floating avatar glances toward the last touch anywhere in the chat
  const gaze = useRef(createGazeSource()).current;
  const onTouch = (e: GestureResponderEvent) => gaze.set({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });

  const agentLabel = agentName(agent.name);
  const chatTitle = isNotes ? tr('chat.notes') : agentLabel;
  // 댓글: the bubble the next message comments on lives in the conversation's draft, so it survives a switch and a remount
  const replyToId = useSyncExternalStore(subscribeDrafts, () => getDraft(conversationId).replyToId);
  const startReply = useCallback(
    (m: ChatMessage) => {
      haptic.light();
      setReplyTarget(conversationId, m.id);
    },
    [conversationId],
  );
  const editing = useMessageEditing(chat.editMessage, chat.deleteAttachment, isNotes ? undefined : startReply, isNotes ? chat.hideAttachment : undefined, isNotes ? chat.deleteMessage : undefined);
  // an edit belongs to the conversation it was started in
  const cancelEdit = editing.cancelEdit;
  useEffect(() => cancelEdit(), [conversationId, cancelEdit]);
  const identity: AgentIdentity = useMemo(() => ({ name: agentLabel, presetId: agent.preset_id }), [agent.preset_id, agentLabel]);
  // what the agent is doing right now: drives the prop inside the avatar and the short line under it
  const activity = useSteadyActivity(useMemo(() => (isNotes ? null : describeActivity(chat.messages)), [chat.messages, isNotes]));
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
  const offline = !core.online && !isNotes;
  // 보관소 only: the memo view (this screen as it always was), the notepad or the file drawer. Memo each time the screen opens.
  const [notesTab, setNotesTab] = useState<'memo' | 'notepad' | 'storage'>('memo');
  const showStorage = isNotes && notesTab === 'storage';
  const showNotepad = isNotes && notesTab === 'notepad';
  useEffect(() => setNotesTab('memo'), [conversationId]);

  // A message picked in the search: bring it to the middle of the list and tint it for a moment. A hit older than what
  // is loaded is fetched first (once per target); if it is still not there after that, we give up and say so.
  const target = focusMessage && focusMessage.conversationId === conversationId ? focusMessage : null;
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const revealing = useRef<string | null>(null);
  useEffect(() => {
    if (!target) return;
    // 보관소 hits live in the memo view, not in the notepad or the file drawer
    if (isNotes && notesTab !== 'memo') {
      setNotesTab('memo');
      return;
    }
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
  }, [target, data, isNotes, notesTab, revealedId, conversationId, revealMessage, jumpToMessage, toast, tr]);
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

  // 보관소 only: a swipe to the right goes back to the chat that was talked in last. In three steps, so that no frame
  // shows a half-way screen: the 보관소 leaves the way the finger moved, the chat is put in place while nothing is
  // shown, and only then it comes in from the left. (Starting the entrance together with the switch showed the 보관소
  // once more, faintly, and then cut to a chat whose messages were not up yet.) With reduced motion it just appears.
  const reduced = useReducedMotion();
  // -1: out of sight to the left, 0: in place, 1: out of sight to the right
  const shift = useSharedValue(0);
  const swipeStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.abs(shift.value), transform: [{ translateX: SWIPE_SHIFT * shift.value }] }));
  /** The chat that is about to come in, while the screen is hidden for it. */
  const arriving = useRef<string | null>(null);
  const swipeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const comeIn = useCallback(() => {
    arriving.current = null;
    shift.value = -1;
    shift.value = withTiming(0, { duration: SWIPE_IN_MS, easing: SWIPE_EASE });
  }, [shift]);
  const openLatestChat = () => {
    const show = (id: string) => {
      haptic.light();
      if (reduced) {
        setActiveConversation(id);
        return;
      }
      if (arriving.current) return; // a second swipe during the first
      arriving.current = id;
      shift.value = withTiming(1, { duration: SWIPE_OUT_MS, easing: SWIPE_EASE });
      swipeTimer.current = setTimeout(() => {
        setActiveConversation(id);
        // the screen must never stay hidden: if the chat did not take over, what is there comes back
        swipeTimer.current = setTimeout(() => {
          if (arriving.current) comeIn();
        }, 500);
      }, SWIPE_SWITCH_MS);
    };
    const id = latestChatId(conversations, lastChatId);
    if (id) show(id);
    // an account with no chat yet gets its first one
    else void ensureConversation().then((c) => show(c.id));
  };
  // the chat has taken the screen's place; two frames later its rows are up too, and it may be seen
  useLayoutEffect(() => {
    if (arriving.current !== conversationId) return;
    if (swipeTimer.current) clearTimeout(swipeTimer.current);
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(comeIn);
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      // left again before it came in: show whatever is here now
      if (arriving.current === conversationId) comeIn();
    };
  }, [conversationId, comeIn]);
  useEffect(
    () => () => {
      if (swipeTimer.current) clearTimeout(swipeTimer.current);
    },
    [],
  );

  // swipe left anywhere in the chat -> the conversation drawer slides in from the right (swipe right or a tap on
  // the blurred strip closes it). Vertical drags fail fast so the message list keeps scrolling normally.
  // In 보관소 the same gesture also takes a swipe to the right (see openLatestChat).
  const openList = usePanGesture({
    // the notepad's editor is a web view: a sideways drag there is text selection or caret movement, not a swipe
    enabled: !showNotepad,
    activeOffsetX: isNotes ? [-24, 24] : -24,
    // a chat gives up on a move to the right; 보관소 must not (a range this wide is never left).
    // Spelled out as a value: the worklets compiler does not take a spread in this object.
    failOffsetX: isNotes ? [-SWIPE_NO_LIMIT, SWIPE_NO_LIMIT] : 24,
    failOffsetY: [-14, 14],
    runOnJS: true,
    onDeactivate: (e) => {
      if (e.canceled) return;
      const target = swipeTarget(e, isNotes);
      if (target === 'conversations') router.push('/conversations');
      else if (target === 'latest-chat') openLatestChat();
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
    <Animated.View testID="chat-swipe-area" style={[{ flex: 1 }, swipeStyle]} onTouchStart={onTouch} onTouchMove={onTouch}>
      <View
        onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: t.spacing.lg, paddingTop: 2, paddingBottom: t.spacing.sm }}
      >
        {isNotes ? (
          <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
            <Icon name="pin" size={20} color={t.colors.primary} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          {/* the agent's name stops short of the avatar in the middle of the row */}
          <AppText variant="h4" numberOfLines={1} testID="chat-title" style={[{ fontFamily: titleFont(chatTitle) }, isNotes ? undefined : { maxWidth: '50%', paddingRight: AGENT_FULL / 2 - 8 }]}>
            {chatTitle}
          </AppText>
        </View>
        <IconButton name="albums-outline" label={tr('chat.conversations')} onPress={() => router.push('/conversations')} testID="conversations-button" />
      </View>

      {isNotes ? (
        <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
          <Segmented
            kind="tab"
            label={tr('storage.tabsLabel')}
            value={notesTab}
            onChange={setNotesTab}
            items={[
              { id: 'memo', label: tr('storage.tabMemo'), testID: 'notes-tab-memo' },
              { id: 'notepad', label: tr('storage.tabNotepad'), testID: 'notes-tab-notepad' },
              { id: 'storage', label: tr('storage.tabStorage'), testID: 'notes-tab-storage' },
            ]}
          />
        </View>
      ) : null}

      {showStorage ? (
        <StorageView conversationId={conversationId} />
      ) : showNotepad ? (
        <NotepadView />
      ) : (
      <>
      {offline ? (
        <View style={{ paddingHorizontal: t.spacing.lg, paddingTop: AGENT_FULL / 2 + AGENT_DROP + t.spacing.xs, paddingBottom: t.spacing.sm }}>
          <Banner
            tone="warning"
            icon="cloud-offline-outline"
            text={
              !core.hasCore
                ? tr('chat.bannerNoPc')
                : tr('chat.bannerOffline', { queue: core.queueLength > 0 ? tr('chat.bannerQueue', { count: core.queueLength }) : '' })
            }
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
            {...(isNotes ? {} : { onReply: startReply, onAgentMenu: editing.onAgentMenu, onQuotePress: jumpToMessage })}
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
            {isNotes ? (
              <>
                <Icon name="pin" size={48} color={t.colors.primary} />
                <AppText variant="h3">{tr('chat.notesEmptyTitle')}</AppText>
                <AppText tone="muted" style={{ textAlign: 'center' }}>
                  {tr('chat.notesEmptyBody')}
                </AppText>
              </>
            ) : (
              <>
                <AppText variant="h3">{tr('chat.emptyTitle')}</AppText>
                <View style={{ gap: t.spacing.sm, alignItems: 'center' }}>
                  {suggestions.map((s) => (
                    <Chip key={s} label={s} onPress={() => void chat.send(s)} />
                  ))}
                </View>
              </>
            )}
          </View>
        }
      />
      <ChatTopFade />
      <JumpToLatestButton visible={showJump} onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })} />
      </View>
      {/* over the header and the list, so it straddles the name row */}
      {isNotes ? null : <FloatingAgent name={agentLabel} presetId={agent.preset_id} gaze={gaze} activity={activity} top={headerHeight - AGENT_FULL / 2 + AGENT_DROP} />}

      <Composer
        key={conversationId}
        draftKey={conversationId}
        replyTo={!isNotes && replyToId ? { id: replyToId, name: replyOriginal?.role === 'user' ? null : agentLabel, text: replyOriginal?.content ?? null } : null}
        slashCatalog={isNotes ? undefined : core.agentCatalog}
        editing={editing.editTarget ? { id: editing.editTarget.id, text: editing.editTarget.content, note: isNotes ? null : tr('chat.editNote', { name: agentLabel }) } : null}
        onSaveEdit={editing.saveEdit}
        onCancelEdit={editing.cancelEdit}
        {...(isNotes ? { placeholder: tr('chat.notesPlaceholder') } : {})}
        onSend={async (text, attachments, replyTo) => {
          const res = await chat.send(text, { attachments, ...(replyTo ? { replyToId: replyTo } : {}), ...(isNotes ? {} : { engine: core.engine ?? undefined }) });
          // a cancelled upload is the user's own choice: no toast (the typed text is not put back, like after a failure)
          if (!res.ok && !res.cancelled) toast.show({ message: res.error, tone: 'danger' });
        }}
      />
      </>
      )}
      {editing.element}
    </Animated.View>
    </GestureDetector>
    </KeyboardAvoidingView>
    </ConversationIdContext.Provider>
  );
}
