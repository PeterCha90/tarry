import { useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, View, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { router } from 'expo-router';
import { useChat, useConversations, useCoreStatus, useProfile } from '@/data/hooks';
import { useActiveConversationId } from '@/state/app';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Chip, Icon, IconButton, PressableScale, Screen } from '@/ui/primitives';
import { AgentAvatar } from '@/ui/DogAvatar';
import { FloatingAgent } from '@/ui/FloatingAgent';
import { createGazeSource } from '@/lib/agentEyes';
import { Composer } from '@/features/chat/Composer';
import { EngineSheet } from '@/features/chat/EngineSheet';
import { MessageBubble, type AgentIdentity } from '@/features/chat/MessageBubble';
import { ConversationIdContext } from '@/features/chat/SurfaceSlot';
import { engineLabel } from '@/lib/engines';
import { useToast } from '@/ui/Toast';

const SUGGESTIONS = ['내일 오후 3시에 치과 일정 잡아줘', '금요일까지 보고서 쓰기', 'https://react.dev/blog 나중에 읽을래'];

export default function ChatTab() {
  const conversationId = useActiveConversationId();
  return (
    <Screen edges={['top']} testID="chat-screen">
      {conversationId ? <ChatView conversationId={conversationId} /> : null}
    </Screen>
  );
}

/** 메모장 conversations (`kind === 'notes'`) have no agent taking part. */
function isNotesConversation(c: object | undefined): boolean {
  return (c as { kind?: string } | undefined)?.kind === 'notes';
}

function ChatView({ conversationId }: { conversationId: string }) {
  const t = useTheme();
  const toast = useToast();
  const chat = useChat(conversationId);
  const core = useCoreStatus();
  const { agent } = useProfile();
  const [engineOpen, setEngineOpen] = useState(false);
  const { conversations } = useConversations();
  const isNotes = isNotesConversation(conversations.find((c) => c.id === conversationId));
  const [scrolled, setScrolled] = useState(false);
  // the floating avatar glances toward the last touch anywhere in the chat
  const gaze = useRef(createGazeSource()).current;
  const onTouch = (e: GestureResponderEvent) => gaze.set({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = e.nativeEvent.contentOffset.y > 24;
    setScrolled((prev) => (prev === next ? prev : next));
  };

  const identity: AgentIdentity = useMemo(() => ({ name: agent.name, presetId: agent.preset_id, imageUrl: agent.image_url }), [agent]);
  // Inverted list: newest first.
  const data = useMemo(() => [...chat.messages].reverse(), [chat.messages]);
  const offline = !core.online;

  return (
    <ConversationIdContext.Provider value={conversationId}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} onTouchStart={onTouch} onTouchMove={onTouch}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.sm }}>
        <AgentAvatar presetId={agent.preset_id} imageUrl={agent.image_url} size={40} />
        <View style={{ flex: 1 }}>
          <AppText variant="h4" numberOfLines={1}>
            {agent.name}
          </AppText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View testID="core-dot" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: offline ? t.status.offline : t.status.online }} />
            <AppText variant="caption" tone="muted" testID="core-status-text">
              {!core.hasCore ? '연결된 PC 없음' : offline ? 'PC 오프라인' : 'PC 온라인'}
            </AppText>
          </View>
        </View>
        <PressableScale
          testID="engine-button"
          accessibilityRole="button"
          accessibilityLabel={`AI 엔진 선택, 현재 ${engineLabel(core.engine)}`}
          onPress={() => setEngineOpen(true)}
          haptics
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: t.radius.full, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}
        >
          <Icon name="sparkles" size={14} color={t.colors.primary} />
          <AppText variant="label" weight="semibold">
            {engineLabel(core.engine)}
          </AppText>
          <Icon name="chevron-down" size={14} color={t.colors.textMuted} />
        </PressableScale>
        <IconButton name="albums-outline" label="대화 목록" onPress={() => router.push('/conversations')} testID="conversations-button" />
      </View>

      {offline ? (
        <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
          <Banner
            tone="warning"
            icon="cloud-offline-outline"
            text={
              !core.hasCore
                ? '연결된 PC가 없어요. 설정에서 PC와 연결해 주세요'
                : `PC가 오프라인이에요${core.queueLength > 0 ? ` · 대기 중 ${core.queueLength}건` : ''}. 요청은 PC가 켜지면 순서대로 처리돼요`
            }
          />
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
      <FlatList
        testID="message-list"
        data={data}
        inverted
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => <MessageBubble message={item} agent={identity} />}
        contentContainerStyle={{ paddingVertical: t.spacing.md, flexGrow: 1 }}
        onScroll={onScroll}
        scrollEventThrottle={64}
        // inverted list: the footer sits at the visual top, below the floating avatar
        ListFooterComponent={isNotes ? undefined : <View style={{ height: 72 }} />}
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={{ transform: [{ scaleY: -1 }], flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl, gap: t.spacing.md }}>
            <AppText variant="h3">무엇을 도와드릴까요?</AppText>
            <View style={{ gap: t.spacing.sm, alignItems: 'center' }}>
              {SUGGESTIONS.map((s) => (
                <Chip key={s} label={s} onPress={() => void chat.send(s)} />
              ))}
            </View>
          </View>
        }
      />
      {isNotes ? null : <FloatingAgent name={agent.name} presetId={agent.preset_id} imageUrl={agent.image_url} gaze={gaze} compact={scrolled} />}
      </View>

      <Composer
        onSend={async (text, attachments) => {
          const res = await chat.send(text, { attachments, engine: core.engine ?? undefined });
          if (!res.ok) toast.show({ message: res.error, tone: 'danger' });
        }}
      />
      <EngineSheet visible={engineOpen} onClose={() => setEngineOpen(false)} />
    </KeyboardAvoidingView>
    </ConversationIdContext.Provider>
  );
}
