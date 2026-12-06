import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, View } from 'react-native';
import { router } from 'expo-router';
import { useMemory } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Banner, Button, Card, EmptyState, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { formatAgo } from '@/lib/format';
import { haptic } from '@/native/haptics';

/** MEM-6: list / search / delete what the assistant remembers. Everything runs as jobs on the Core PC. */
export default function MemoryScreen() {
  const t = useTheme();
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
    Alert.alert('이 기억을 지울까요?', `"${title}"을(를) 태리가 더 이상 기억하지 않아요.`, [
      { text: '취소', style: 'cancel' },
      {
        text: '지우기',
        style: 'destructive',
        onPress: async () => {
          const res = await mem.remove(path);
          if (res.ok) {
            haptic.warning();
            toast.show({ message: '기억을 지웠어요' });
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
            title="PC가 오프라인이에요"
            description="기억은 Core PC에만 저장돼 있어서, PC가 켜져 있을 때만 볼 수 있어요."
            action={<Button label="다시 시도" variant="secondary" fullWidth={false} onPress={() => void load(query)} testID="memory-retry" />}
          />
        );
      case 'unavailable':
        return <EmptyState icon="construct-outline" title="기억 기능을 쓸 수 없어요" description="Core PC에서 기억 기능(ai-memory)이 꺼져 있거나 설치되지 않았어요. PC 앱의 설정을 확인해 주세요." />;
      case 'error':
        return <EmptyState icon="alert-circle-outline" title="기억을 불러오지 못했어요" description={mem.error ?? '잠시 후 다시 시도해 주세요'} action={<Button label="다시 시도" variant="secondary" fullWidth={false} onPress={() => void load(query)} />} />;
      case 'idle':
      case 'loading':
        return mem.items.length === 0 ? (
          <View style={{ padding: t.spacing.xxxl, alignItems: 'center' }}>
            <ActivityIndicator color={t.colors.primary} />
            <AppText tone="muted" style={{ marginTop: t.spacing.md }}>
              PC에서 기억을 찾는 중...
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
      <ScreenHeader title="기억" subtitle="태리가 기억하고 있는 것들" left={<IconButton name="chevron-back" label="뒤로" onPress={() => router.back()} />} />
      <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.md, gap: t.spacing.sm }}>
        <TextField icon="search" value={query} onChangeText={setQuery} placeholder="기억 검색" returnKeyType="search" clearButtonMode="while-editing" testID="memory-search" accessibilityLabel="기억 검색" />
        <Banner tone="info" icon="lock-closed-outline" text="기억은 Core PC에만 저장되고 서버로 올라가지 않아요" />
      </View>
      {body()}
      {showList ? (
        <FlatList
          testID="memory-list"
          data={mem.items}
          keyExtractor={(m) => m.path}
          contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.sm }}
          ListEmptyComponent={<EmptyState icon="sparkles-outline" title={mem.query ? '검색 결과가 없어요' : '아직 기억이 없어요'} description={mem.query ? '다른 단어로 찾아보세요' : '대화하면서 태리가 중요한 것들을 기억해 둘 거예요'} />}
          renderItem={({ item }) => (
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText weight="semibold">{item.title}</AppText>
                  <AppText variant="label" tone="muted">
                    {item.snippet}
                  </AppText>
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 4 }}>
                    <Badge text={item.project} tone="info" />
                    <AppText variant="caption" tone="muted">
                      {formatAgo(item.updatedAt)}
                    </AppText>
                  </View>
                </View>
                <IconButton name="trash-outline" label={`${item.title} 지우기`} size={20} color={t.tones.danger.solid} onPress={() => confirmDelete(item.path, item.title)} testID={`delete-memory-${item.path}`} />
              </View>
            </Card>
          )}
        />
      ) : null}
    </Screen>
  );
}
