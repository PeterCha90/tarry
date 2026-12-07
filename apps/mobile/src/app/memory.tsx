import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, View } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { useMemory } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Banner, Button, Card, EmptyState, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { formatWhen } from '@/lib/format';
import type { MemoryItem } from '@/data/ports';
import { haptic } from '@/native/haptics';

const KIND_LABEL = { conversation: 'memory.kindConversation', handoff: 'memory.kindHandoff', note: 'memory.kindNote' } as const satisfies Record<MemoryItem['kind'], string>;

/** `assistant` is the chat itself; other projects are workspace folders worth naming. */
const projectLabel = (p: string) => {
  const name = p.split('/').pop() ?? '';
  return name && name !== 'assistant' ? name : null;
};

/** MEM-6: list / search / delete what the assistant remembers. Everything runs as jobs on the Core PC. */
export default function MemoryScreen() {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const mem = useMemory();
  const [query, setQuery] = useState('');
  const first = useRef(true);
  const { load } = mem;

  useEffect(() => {
    const delay = first.current ? 0 : 350;
    first.current = false;
    const id = setTimeout(() => void load(query), delay);
    return () => clearTimeout(id);
  }, [query, load]);

  const confirmDelete = (path: string, title: string) => {
    Alert.alert(tr('memory.deleteConfirm'), tr('memory.deleteBody', { title }), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('memory.delete'),
        style: 'destructive',
        onPress: async () => {
          const res = await mem.remove(path);
          if (res.ok) {
            haptic.warning();
            toast.show({ message: tr('memory.deleted') });
          } else toast.show({ message: res.error, tone: 'danger' });
        },
      },
    ]);
  };

  const body = () => {
    switch (mem.status) {
      case 'offline':
        return (
          <EmptyState
            icon="cloud-offline-outline"
            title={tr('memory.offlineTitle')}
            description={tr('memory.offlineBody')}
            action={<Button label={tr('common.retry')} variant="secondary" fullWidth={false} onPress={() => void load(query)} testID="memory-retry" />}
          />
        );
      case 'unavailable':
        return <EmptyState icon="construct-outline" title={tr('memory.unavailableTitle')} description={tr('memory.unavailableBody')} />;
      case 'error':
        return <EmptyState icon="alert-circle-outline" title={tr('memory.errorTitle')} description={mem.error ?? tr('memory.errorBody')} action={<Button label={tr('common.retry')} variant="secondary" fullWidth={false} onPress={() => void load(query)} />} />;
      case 'idle':
      case 'loading':
        return mem.items.length === 0 ? (
          <View style={{ padding: t.spacing.xxxl, alignItems: 'center' }}>
            <ActivityIndicator color={t.colors.primary} />
            <AppText tone="muted" style={{ marginTop: t.spacing.md }}>
              {tr('memory.loading')}
            </AppText>
          </View>
        ) : null;
      default:
        return null;
    }
  };

  const showList = mem.status === 'ready' || (mem.status === 'loading' && mem.items.length > 0);

  return (
    <Screen edges={['top', 'bottom']} testID="memory-screen">
      <ScreenHeader title={tr('memory.title')} subtitle={tr('memory.subtitle')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.md, gap: t.spacing.sm }}>
        <TextField icon="search" value={query} onChangeText={setQuery} placeholder={tr('memory.search')} returnKeyType="search" clearButtonMode="while-editing" testID="memory-search" accessibilityLabel={tr('memory.search')} />
        <Banner tone="info" icon="lock-closed-outline" text={tr('memory.privacy')} />
      </View>
      {body()}
      {showList ? (
        <FlatList
          testID="memory-list"
          data={mem.items}
          keyExtractor={(m) => m.path}
          contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.sm }}
          ListEmptyComponent={<EmptyState icon="sparkles-outline" title={mem.query ? tr('memory.noResults') : tr('memory.emptyTitle')} description={mem.query ? tr('bookmark.searchHint') : tr('memory.emptyBody')} />}
          renderItem={({ item }) => {
            const project = projectLabel(item.project);
            const when = formatWhen(item.updatedAt);
            return (
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText weight="semibold">{item.title}</AppText>
                  {item.snippet ? (
                    <AppText variant="label" tone="muted" numberOfLines={2}>
                      {item.snippet}
                    </AppText>
                  ) : null}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 }}>
                    <Badge text={tr(KIND_LABEL[item.kind])} />
                    {project ? <Badge text={project} tone="info" /> : null}
                    {when ? (
                      <AppText variant="caption" tone="muted" testID={`memory-when-${item.path}`}>
                        {when}
                      </AppText>
                    ) : null}
                  </View>
                </View>
                <IconButton name="trash-outline" label={tr('memory.deleteItem', { title: item.title })} size={20} color={t.tones.danger.solid} onPress={() => confirmDelete(item.path, item.title)} testID={`delete-memory-${item.path}`} />
              </View>
            </Card>
            );
          }}
        />
      ) : null}
    </Screen>
  );
}
