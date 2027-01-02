import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut, Keyframe, useReducedMotion } from 'react-native-reanimated';
import { KeyboardController } from 'react-native-keyboard-controller';
import { router } from 'expo-router';
import { useChat, useConversations, useCoreStatus, useProfile } from '@/data/hooks';
import { Composer } from '@/features/chat/Composer';
import { MessageBubble, type AgentIdentity } from '@/features/chat/MessageBubble';
import { ConversationIdContext } from '@/features/chat/SurfaceSlot';
import { getDraft, subscribeDrafts } from '@/features/chat/drafts';
import { agentName, useTr } from '@/i18n';
import { latestChatId, setActiveConversation, useAppState } from '@/state/app';
import { useTheme } from '@/theme';
import { AgentAvatar } from '@/ui/DogAvatar';
import { AppText, IconButton, PressableScale } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';

const DURATION = 180;
const rise = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 10 }, { scale: 0.97 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
}).duration(DURATION);

/**
 * The agent within reach while writing: a round button at the bottom right of the 메모장 that opens a small chat over
 * the note. It continues the latest chat (the same one the chat tab shows), and every message says which note is open,
 * so "add this to the note" needs no explaining. The caller holds `open`.
 */
export function NoteChat({ noteId, open, onOpenChange }: { noteId: string | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { agent } = useProfile();
  const { conversations, ensureConversation, createConversation } = useConversations();
  const { lastChatId } = useAppState();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const name = agentName(agent.name);

  const show = () => {
    // the keyboard belongs to the note's web view: React Native's own dismiss does not reach it
    void KeyboardController.dismiss();
    onOpenChange(true);
    const id = latestChatId(conversations, lastChatId);
    setConversationId(id);
    // an account with no chat yet gets its first one
    if (!id) {
      ensureConversation().then(
        (c) => setConversationId(c.id),
        () => {
          onOpenChange(false);
          toast.show({ message: tr('common.unknownError'), tone: 'danger' });
        },
      );
    }
  };
  const creating = useRef(false);
  const startNew = async () => {
    if (creating.current) return;
    creating.current = true;
    try {
      setConversationId((await createConversation()).id);
    } catch {
      toast.show({ message: tr('common.unknownError'), tone: 'danger' });
    } finally {
      creating.current = false;
    }
  };

  if (!open) {
    return (
      <PressableScale testID="note-chat-open" accessibilityRole="button" accessibilityLabel={tr('notepad.chatOpen', { name })} haptics onPress={show} scaleTo={0.92} style={[styles.fab, styles.shadow, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
        <AgentAvatar presetId={agent.preset_id} size={46} />
      </PressableScale>
    );
  }
  return <Panel key={conversationId ?? ''} conversationId={conversationId} noteId={noteId} name={name} presetId={agent.preset_id} onNew={() => void startNew()} onClose={() => onOpenChange(false)} />;
}

function Panel({ conversationId, noteId, name, presetId, onNew, onClose }: { conversationId: string | null; noteId: string | null; name: string; presetId: string | null; onNew: () => void; onClose: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();

  // the note stays on this tab, the big chat is on another one
  const expand = () => {
    if (!conversationId) return;
    setActiveConversation(conversationId);
    onClose();
    router.navigate('/');
  };

  // Android back closes the chat first, then the note
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  return (
    <Animated.View
      testID="note-chat"
      entering={reduced ? FadeIn.duration(DURATION) : rise}
      exiting={FadeOut.duration(120)}
      style={[styles.panel, styles.shadow, { width: Math.min(width - 24, 420), backgroundColor: t.colors.bg, borderColor: t.colors.border }]}
    >
      <View style={[styles.clip, { backgroundColor: t.colors.bg }]}>
        <View style={[styles.head, { borderBottomColor: t.colors.border }]}>
          <AgentAvatar presetId={presetId} size={28} />
          <AppText weight="semibold" numberOfLines={1} style={styles.name}>
            {name}
          </AppText>
          <IconButton name="add" label={tr('conversations.newConversation')} onPress={onNew} testID="note-chat-new" />
          <IconButton name="expand-outline" size={19} label={tr('notepad.chatExpand')} disabled={!conversationId} onPress={expand} testID="note-chat-expand" />
          <IconButton name="close" label={tr('notepad.chatClose')} onPress={onClose} testID="note-chat-close" />
        </View>
        {conversationId ? (
          <ConversationIdContext.Provider value={conversationId}>
            <Conversation conversationId={conversationId} noteId={noteId} name={name} presetId={presetId} />
          </ConversationIdContext.Provider>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={t.colors.primary} />
          </View>
        )}
      </View>
    </Animated.View>
  );
}

function Conversation({ conversationId, noteId, name, presetId }: { conversationId: string; noteId: string | null; name: string; presetId: string | null }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const chat = useChat(conversationId);
  const core = useCoreStatus();
  const identity: AgentIdentity = useMemo(() => ({ name, presetId }), [name, presetId]);
  const data = useMemo(() => [...chat.messages].reverse(), [chat.messages]);
  const byId = useMemo(() => new Map(chat.messages.map((m) => [m.id, m])), [chat.messages]);
  // a 댓글 started in the chat screen is part of the same draft
  const replyToId = useSyncExternalStore(subscribeDrafts, () => getDraft(conversationId).replyToId);
  const replyOriginal = replyToId ? byId.get(replyToId) : undefined;
  const cancelUpload = useCallback((id: string) => chat.cancelSend(id), [chat]);

  return (
    <>
      <FlatList
        testID="note-chat-messages"
        style={styles.list}
        data={data}
        inverted
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => (
          <MessageBubble message={item} agent={identity} onCancelUpload={(m) => cancelUpload(m.id)} replyOriginal={item.replyToId ? byId.get(item.replyToId) : undefined} />
        )}
        contentContainerStyle={{ paddingVertical: t.spacing.sm, flexGrow: 1 }}
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={[styles.center, { transform: [{ scaleY: -1 }], padding: t.spacing.lg }]}>
            <AppText tone="muted" style={{ textAlign: 'center' }}>
              {tr('notepad.chatHint')}
            </AppText>
          </View>
        }
      />
      <Composer
        draftKey={conversationId}
        replyTo={replyToId ? { id: replyToId, name: replyOriginal?.role === 'user' ? null : name, text: replyOriginal?.content ?? null } : null}
        slashCatalog={core.agentCatalog}
        onSend={async (text, attachments, replyTo) => {
          const res = await chat.send(text, { attachments, ...(replyTo ? { replyToId: replyTo } : {}), ...(noteId ? { openNoteId: noteId } : {}), engine: core.engine ?? undefined });
          if (!res.ok && !res.cancelled) toast.show({ message: res.error, tone: 'danger' });
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  fab: { position: 'absolute', right: 16, bottom: 14, width: 52, height: 52, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  shadow: { shadowColor: '#2A2622', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  // short enough to leave the first lines of the note in view; above the keyboard it takes what is left
  panel: { position: 'absolute', right: 12, bottom: 10, height: '94%', maxHeight: 400, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  // the shadow needs an unclipped view around the rounded corners
  clip: { flex: 1, borderRadius: 18, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 12, paddingRight: 4, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { flex: 1, marginLeft: 6 },
  list: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
