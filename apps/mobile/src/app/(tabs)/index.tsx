import { useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, View, type GestureResponderEvent } from 'react-native';
import { router } from 'expo-router';
import { agentName, useTr } from '@/i18n';
import { useChat, useConversations, useCoreStatus, useProfile } from '@/data/hooks';
import { useActiveConversationId } from '@/state/app';
import { useTheme } from '@/theme';
import { AppText, Banner, Button, Chip, Icon, IconButton, PressableScale, Screen } from '@/ui/primitives';
import { FloatingAgent } from '@/ui/FloatingAgent';
import { createGazeSource } from '@/lib/agentEyes';
import { Composer } from '@/features/chat/Composer';
import { EngineSheet } from '@/features/chat/EngineSheet';
import { useMessageEditing } from '@/features/chat/MessageActions';
import { MessageBubble, type AgentIdentity } from '@/features/chat/MessageBubble';
import { ConversationIdContext } from '@/features/chat/SurfaceSlot';
import { engineLabel } from '@/lib/engines';
import { useToast } from '@/ui/Toast';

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
  const editing = useMessageEditing(chat.editMessage);
  const { agent } = useProfile();
  const [engineOpen, setEngineOpen] = useState(false);
  const { conversations } = useConversations();
  // 메모장 (notes-to-self): no agent, no engine, no offline queue
  const isNotes = conversations.find((c) => c.id === conversationId)?.kind === 'notes';
  // the floating avatar glances toward the last touch anywhere in the chat
  const gaze = useRef(createGazeSource()).current;
  const onTouch = (e: GestureResponderEvent) => gaze.set({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });

  const agentLabel = agentName(agent.name);
  const identity: AgentIdentity = useMemo(() => ({ name: agentLabel, presetId: agent.preset_id, imageUrl: agent.image_url }), [agent, agentLabel]);
  // Inverted list: newest first.
  const data = useMemo(() => [...chat.messages].reverse(), [chat.messages]);
  const offline = !core.online && !isNotes;

  return (
    <ConversationIdContext.Provider value={conversationId}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} onTouchStart={onTouch} onTouchMove={onTouch}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.sm }}>
        {isNotes ? (
          <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
            <Icon name="pin" size={20} color={t.colors.primary} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <AppText variant="h4" numberOfLines={1}>
            {isNotes ? tr('chat.notes') : agentLabel}
          </AppText>
          {isNotes ? (
            <AppText variant="caption" tone="muted" testID="notes-subtitle">
              {tr('chat.notesSubtitle')}
            </AppText>
          ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View testID="core-dot" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: offline ? t.status.offline : t.status.online }} />
            <AppText variant="caption" tone="muted" testID="core-status-text">
              {!core.hasCore ? tr('chat.noPc') : offline ? tr('chat.pcOffline') : tr('chat.pcOnline')}
            </AppText>
          </View>
          )}
        </View>
        {isNotes ? null : (
        <PressableScale
          testID="engine-button"
          accessibilityRole="button"
          accessibilityLabel={tr('chat.engineButton', { engine: engineLabel(core.engine) })}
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
        )}
        <IconButton name="albums-outline" label={tr('chat.conversations')} onPress={() => router.push('/conversations')} testID="conversations-button" />
      </View>

      {offline ? (
        <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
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
        testID="message-list"
        data={data}
        inverted
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => <MessageBubble message={item} agent={identity} onEdit={editing.onEdit} />}
        contentContainerStyle={{ paddingVertical: t.spacing.md, flexGrow: 1 }}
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
      {isNotes ? null : <FloatingAgent name={agentLabel} presetId={agent.preset_id} imageUrl={agent.image_url} gaze={gaze} />}
      </View>

      <Composer
        {...(isNotes ? { placeholder: tr('chat.notesPlaceholder') } : {})}
        onSend={async (text, attachments) => {
          const res = await chat.send(text, { attachments, ...(isNotes ? {} : { engine: core.engine ?? undefined }) });
          if (!res.ok) toast.show({ message: res.error, tone: 'danger' });
        }}
      />
      {editing.element}
      {isNotes ? null : <EngineSheet visible={engineOpen} onClose={() => setEngineOpen(false)} />}
    </KeyboardAvoidingView>
    </ConversationIdContext.Provider>
  );
}
