import { Alert, FlatList, View } from 'react-native';
import { router } from 'expo-router';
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
  const toast = useToast();
  const { chat } = usePorts();
  const { conversations, createConversation } = useConversations();
  const { activeConversationId } = useAppState();
  const currentId = activeConversationId ?? conversations[0]?.id;

  const remove = (id: string, title: string | null) => {
    Alert.alert('대화를 삭제할까요?', `"${title ?? '새 대화'}"의 모든 메시지가 모든 기기에서 지워져요.`, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          haptic.warning();
          await chat.deleteConversation(id);
          if (id === currentId) setActiveConversation(null);
          toast.show({ message: '대화를 삭제했어요' });
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <ScreenHeader
        title="대화"
        left={<IconButton name="chevron-back" label="뒤로" onPress={() => router.back()} />}
        right={
          <IconButton
            name="add"
            label="새 대화"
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
        ListEmptyComponent={<EmptyState icon="chatbubbles-outline" title="대화가 없어요" description="새 대화를 시작해 보세요" />}
        renderItem={({ item }) => (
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
                <AppText weight="semibold">{item.title ?? '새 대화'}</AppText>
                <AppText variant="caption" tone="muted">
                  {formatAgo(item.created_at)} 시작
                </AppText>
              </View>
              <IconButton name="trash-outline" label="대화 삭제" color={t.tones.danger.solid} size={20} onPress={() => remove(item.id, item.title)} />
            </PressableScale>
          </Card>
        )}
      />
    </Screen>
  );
}
