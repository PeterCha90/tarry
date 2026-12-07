import { Alert, FlatList, View } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { usePorts } from '@/data/provider';
import { useConversations } from '@/data/hooks';
import { setActiveConversation, useAppState } from '@/state/app';
import { useTheme } from '@/theme';
import { AppText, Button, Card, EmptyState, Icon, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { formatAgo } from '@/lib/format';
import { haptic } from '@/native/haptics';

/** CHAT-8: switch, start and delete conversations (deletion syncs to every device). */
export default function Conversations() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const { chat } = usePorts();
  const { conversations, createConversation } = useConversations();
  const { activeConversationId } = useAppState();
  const currentId = activeConversationId ?? conversations.find((c) => c.kind !== 'notes')?.id;

  const remove = (id: string, title: string | null) => {
    Alert.alert(tr('conversations.deleteConfirm'), tr('conversations.deleteBody', { title: title ?? tr('conversations.newConversation') }), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: async () => {
          haptic.warning();
          await chat.deleteConversation(id);
          if (id === currentId) setActiveConversation(null);
          toast.show({ message: tr('conversations.deleted') });
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <ScreenHeader
        title={tr('conversations.title')}
        left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />}
        right={
          <IconButton
            name="add"
            label={tr('conversations.newConversation')}
            tone="primary"
            testID="new-conversation"
            onPress={async () => {
              const c = await createConversation();
              setActiveConversation(c.id);
              router.back();
            }}
          />
        }
      />
      <FlatList
        data={conversations}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.sm }}
        ListEmptyComponent={<EmptyState icon="chatbubbles-outline" title={tr('conversations.emptyTitle')} description={tr('conversations.emptyDesc')} />}
        // only 메모장 left: still invite the user to start a chat
        ListFooterComponent={conversations.length > 0 && conversations.every((c) => c.kind === 'notes') ? <EmptyState icon="chatbubbles-outline" title={tr('conversations.noneYet')} description={tr('conversations.emptyDesc')} /> : undefined}
        renderItem={({ item }) => item.kind === 'notes' ? (
          // 메모장: pinned first, notes-to-self, cannot be deleted
          <Card padded={false}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={tr('conversations.notesLabel')}
              testID="notes-conversation"
              onPress={() => {
                setActiveConversation(item.id);
                router.back();
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.spacing.lg }}
            >
              <View style={{ flex: 1 }}>
                <AppText weight="semibold">{tr('chat.notes')}</AppText>
                <AppText variant="caption" tone="muted">
                  {tr('chat.notesPrivate')}
                </AppText>
              </View>
              {/* pin at the right end, like the PC list */}
              <Icon name="pin" size={20} color={item.id === currentId ? t.colors.primary : t.colors.textMuted} />
            </PressableScale>
          </Card>
        ) : (
          <Card padded={false}>
            <PressableScale
              accessibilityRole="button"
              onPress={() => {
                setActiveConversation(item.id);
                router.back();
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.spacing.lg }}
            >
              <Icon name={item.id === currentId ? 'chatbubble-ellipses' : 'chatbubble-outline'} size={22} color={item.id === currentId ? t.colors.primary : t.colors.textMuted} />
              <View style={{ flex: 1 }}>
                <AppText weight="semibold">{item.title ?? tr('conversations.newConversation')}</AppText>
                <AppText variant="caption" tone="muted">
                  {tr('conversations.startedAgo', { when: formatAgo(item.created_at) })}
                </AppText>
              </View>
              <IconButton name="trash-outline" label={tr('conversations.deleteLabel')} color={t.tones.danger.solid} size={20} onPress={() => remove(item.id, item.title)} />
            </PressableScale>
          </Card>
        )}
      />
    </Screen>
  );
}
