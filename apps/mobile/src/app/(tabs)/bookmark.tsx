import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import type { Bookmark } from '@tarry/shared';
import { useBookmarks } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Button, Chip, EmptyState, Icon, IconButton, ListRow, PressableScale, Screen, ScreenHeader, Separator, TextField } from '@/ui/primitives';
import { ChipTabs } from '@/ui/ChipTabs';
import { CategoryManagerSheet } from '@/ui/CategoryManagerSheet';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { ALL_TAB, UNSORTED_TAB, visibleBookmarks } from '@/features/bookmark/bookmarkLogic';
import { formatAgo, hostOf } from '@/lib/format';
import { haptic } from '@/native/haptics';

export default function BookmarkTab() {
  const t = useTheme();
  const toast = useToast();
  const bm = useBookmarks();
  const [tab, setTab] = useState(ALL_TAB);
  const [query, setQuery] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [manage, setManage] = useState(false);
  const [menu, setMenu] = useState<Bookmark | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);

  const unsortedCount = bm.bookmarks.filter((b) => b.category_id === null).length;
  const activeTab = tab === ALL_TAB || tab === UNSORTED_TAB || bm.categories.some((c) => c.id === tab) ? tab : ALL_TAB;
  const list = useMemo(() => visibleBookmarks(bm.bookmarks, { tab: activeTab, unreadOnly, query }), [bm.bookmarks, activeTab, unreadOnly, query]);
  const catName = (id: string | null) => bm.categories.find((c) => c.id === id)?.name ?? '미분류';
  const unreadCount = bm.bookmarks.filter((b) => !b.is_read).length;

  const open = async (b: Bookmark) => {
    haptic.light();
    if (!b.is_read) void bm.setRead(b.id, true);
    try {
      await WebBrowser.openBrowserAsync(b.url, { controlsColor: t.colors.primary });
    } catch {
      toast.show({ message: '링크를 열지 못했어요', tone: 'danger' });
    }
  };

  const add = async () => {
    setAdding(true);
    const res = await bm.add(url);
    setAdding(false);
    if (!res.ok) return setAddError(res.error);
    haptic.success();
    setUrl('');
    setAddError(null);
    setAddOpen(false);
    toast.show({ message: '북마크를 저장했어요. 태리가 곧 분류해 줄 거예요', tone: 'success' });
  };

  const confirmRemove = (b: Bookmark) => {
    setMenu(null);
    Alert.alert('북마크를 삭제할까요?', b.title ?? b.url, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => void bm.remove(b.id) },
    ]);
  };

  return (
    <Screen testID="bookmark-screen">
      <ScreenHeader
        title="Bookmark"
        subtitle={unreadCount > 0 ? `안 읽은 링크 ${unreadCount}개` : '모두 읽었어요'}
        right={<IconButton name="add" label="링크 추가" tone="primary" onPress={() => setAddOpen(true)} testID="add-bookmark" />}
      />
      <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.md }}>
        <TextField icon="search" value={query} onChangeText={setQuery} placeholder="제목, 설명, 주소로 검색" returnKeyType="search" clearButtonMode="while-editing" testID="bookmark-search" accessibilityLabel="북마크 검색" />
      </View>
      <ChipTabs
        active={activeTab}
        onChange={setTab}
        tabs={[
          { key: ALL_TAB, label: '전체' },
          ...(unsortedCount > 0 ? [{ key: UNSORTED_TAB, label: `미분류 ${unsortedCount}` }] : []),
          ...bm.categories.map((c) => ({ key: c.id, label: c.name })),
        ]}
        trailing={<IconButton name="options-outline" label="카테고리 관리" size={20} onPress={() => setManage(true)} />}
      />
      <View style={{ flexDirection: 'row', paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.md }}>
        <Chip label="안 읽음만" icon="ellipse" selected={unreadOnly} onPress={() => setUnreadOnly((v) => !v)} testID="unread-only" />
      </View>

      <FlatList
        testID="bookmark-list"
        data={list}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ gap: t.spacing.sm, paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxxl }}
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          <EmptyState
            icon="bookmark-outline"
            title={query ? '검색 결과가 없어요' : '저장한 링크가 없어요'}
            description={query ? '다른 단어로 찾아보세요' : '채팅에 링크를 던져 두면 태리가 정리해 줄게요'}
            action={!query ? <Button label="링크 직접 추가" variant="secondary" fullWidth={false} onPress={() => setAddOpen(true)} /> : undefined}
          />
        }
        renderItem={({ item }) => (
          <Animated.View entering={FadeIn.duration(200)} layout={LinearTransition.springify().damping(22)}>
            <PressableScale
              testID={`bookmark-${item.id}`}
              accessibilityRole="link"
              accessibilityLabel={`${item.title ?? item.url}, ${item.is_read ? '읽음' : '안 읽음'}`}
              onPress={() => open(item)}
              style={{ flexDirection: 'row', gap: 12, padding: 12, backgroundColor: t.colors.surface, borderRadius: t.radius.lg, borderWidth: 1, borderColor: t.colors.border }}
            >
              <Thumb bm={item} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {!item.is_read ? <View testID="unread-dot" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.primary }} /> : null}
                  <AppText weight="semibold" numberOfLines={2} style={{ flex: 1, color: item.is_read ? t.colors.textMuted : t.colors.text }}>
                    {item.title ?? hostOf(item.url)}
                  </AppText>
                </View>
                {item.description ? (
                  <AppText variant="caption" tone="muted" numberOfLines={2}>
                    {item.description}
                  </AppText>
                ) : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                  <Badge text={catName(item.category_id)} tone={item.category_id ? 'info' : 'neutral'} />
                  <AppText variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                    {hostOf(item.url)} · {formatAgo(item.created_at)}
                  </AppText>
                </View>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="더 보기" hitSlop={10} onPress={() => setMenu(item)} testID={`menu-${item.id}`}>
                <Icon name="ellipsis-horizontal" size={20} color={t.colors.textMuted} />
              </Pressable>
            </PressableScale>
          </Animated.View>
        )}
      />

      <Sheet visible={addOpen} onClose={() => setAddOpen(false)} title="링크 추가" footer={<Button label="저장" onPress={add} loading={adding} disabled={!url.trim()} testID="save-bookmark" />}>
        <View style={{ paddingBottom: t.spacing.md }}>
          <TextField value={url} onChangeText={setUrl} placeholder="https://" autoCapitalize="none" autoCorrect={false} keyboardType="url" error={addError} returnKeyType="done" onSubmitEditing={add} autoFocus testID="bookmark-url-input" />
        </View>
      </Sheet>

      <Sheet visible={menu !== null && !moveOpen} onClose={() => setMenu(null)} title={menu?.title ?? '북마크'}>
        {menu ? (
          <View style={{ paddingBottom: t.spacing.md }}>
            <ListRow
              icon={menu.is_read ? 'mail-unread-outline' : 'checkmark-done-outline'}
              title={menu.is_read ? '안 읽음으로 표시' : '읽음으로 표시'}
              onPress={() => {
                void bm.setRead(menu.id, !menu.is_read);
                setMenu(null);
              }}
              testID="menu-toggle-read"
            />
            <Separator />
            <ListRow icon="folder-open-outline" title="카테고리 바꾸기" subtitle={catName(menu.category_id)} onPress={() => setMoveOpen(true)} testID="menu-move" />
            <Separator />
            <ListRow icon="trash-outline" title="삭제" tone="danger" onPress={() => confirmRemove(menu)} testID="menu-delete" />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={moveOpen} onClose={() => setMoveOpen(false)} title="카테고리 선택">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm, paddingBottom: t.spacing.lg }}>
          <Chip label="미분류" selected={menu?.category_id === null} onPress={() => finishMove(null)} />
          {bm.categories.map((c) => (
            <Chip key={c.id} label={c.name} selected={menu?.category_id === c.id} onPress={() => finishMove(c.id)} testID={`move-${c.name}`} />
          ))}
        </View>
      </Sheet>

      <CategoryManagerSheet visible={manage} onClose={() => setManage(false)} title="북마크 카테고리" categories={bm.categories} onCreate={bm.createCategory} onRename={bm.renameCategory} />
    </Screen>
  );

  function finishMove(categoryId: string | null) {
    if (menu) void bm.setCategory(menu.id, categoryId);
    setMoveOpen(false);
    setMenu(null);
    haptic.tap();
  }
}

function Thumb({ bm }: { bm: Bookmark }) {
  const t = useTheme();
  if (bm.thumbnail) return <Image source={{ uri: bm.thumbnail }} style={{ width: 64, height: 64, borderRadius: t.radius.md }} contentFit="cover" accessibilityLabel="썸네일" />;
  const letter = (bm.title ?? hostOf(bm.url)).trim().charAt(0).toUpperCase() || '?';
  return (
    <View style={{ width: 64, height: 64, borderRadius: t.radius.md, backgroundColor: t.colors.primarySubtle, alignItems: 'center', justifyContent: 'center' }}>
      <AppText variant="h2" tone="primary">
        {letter}
      </AppText>
    </View>
  );
}
