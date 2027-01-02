import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import Animated, { FadeIn } from 'react-native-reanimated';
import { rowReflow } from '@/ui/motion';
import type { Bookmark } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useBookmarks, useCoreStatus } from '@/data/hooks';
import { useTheme } from '@/theme';
import { useDogClearance } from '@/state/app';
import { AppText, Badge, Button, Chip, EmptyState, Icon, IconButton, ListRow, PressableScale, Screen, ScreenHeader, Separator, TextField } from '@/ui/primitives';
import { Dropdown } from '@/ui/Dropdown';
import { CategoryManagerSheet } from '@/ui/CategoryManagerSheet';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { ALL_TAB, UNSORTED_TAB, visibleBookmarks } from '@/features/bookmark/bookmarkLogic';
import { useListPrefs } from '@/features/listPrefs';
import { formatAgo, hostOf } from '@/lib/format';
import { haptic } from '@/native/haptics';

export default function BookmarkTab() {
  const t = useTheme();
  const dogClearance = useDogClearance();
  const tr = useTr();
  const toast = useToast();
  const bm = useBookmarks();
  const ai = useCoreStatus().aiEnabled === true;
  // category and unread-only are remembered on this device (see listPrefs); the search text is not
  const [prefs, setPrefs] = useListPrefs();
  const { bookmarkCategory: tab, bookmarkUnreadOnly: unreadOnly } = prefs;
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [manage, setManage] = useState(false);
  const [menu, setMenu] = useState<Bookmark | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);

  const unsortedCount = bm.bookmarks.filter((b) => b.category_id === null).length;
  // a remembered category can be gone (deleted, or nothing is unsorted any more): show All then
  const tabExists = tab === UNSORTED_TAB ? unsortedCount > 0 : bm.categories.some((c) => c.id === tab);
  const activeTab = tab === ALL_TAB || tabExists ? tab : ALL_TAB;
  const list = useMemo(() => visibleBookmarks(bm.bookmarks, { tab: activeTab, unreadOnly, query }), [bm.bookmarks, activeTab, unreadOnly, query]);
  const catName = (id: string | null) => bm.categories.find((c) => c.id === id)?.name ?? tr('bookmark.unsorted');

  const open = async (b: Bookmark) => {
    haptic.light();
    if (!b.is_read) void bm.setRead(b.id, true);
    try {
      await WebBrowser.openBrowserAsync(b.url, { controlsColor: t.colors.primary });
    } catch {
      toast.show({ message: tr('bookmark.openFailed'), tone: 'danger' });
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
    toast.show({ message: tr('bookmark.saved'), tone: 'success' });
  };

  const confirmRemove = (b: Bookmark) => {
    setMenu(null);
    Alert.alert(tr('bookmark.deleteConfirm'), b.title ?? b.url, [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('common.delete'), style: 'destructive', onPress: () => void bm.remove(b.id) },
    ]);
  };

  return (
    <Screen testID="bookmark-screen">
      <ScreenHeader
        title="Bookmark"
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, flexShrink: 1 }}>
            <Chip compact label={tr('bookmark.unreadOnly')} selected={unreadOnly} onPress={() => void setPrefs({ bookmarkUnreadOnly: !unreadOnly })} testID="unread-only" />
            <Dropdown
              maxWidth={104}
              testID="category-filter"
              label={tr('todo.categoryFilter')}
              value={activeTab}
              onChange={(key) => void setPrefs({ bookmarkCategory: key })}
              options={[
                { key: ALL_TAB, label: tr('common.all') },
                ...(unsortedCount > 0 ? [{ key: UNSORTED_TAB, label: tr('bookmark.unsortedCount', { count: unsortedCount }) }] : []),
                ...bm.categories.map((c) => ({ key: c.id, label: c.name })),
              ]}
              action={{ label: tr('todo.manageCategories'), icon: 'options-outline', onPress: () => setManage(true), testID: 'manage-categories' }}
            />
            <IconButton name="add" label={tr('bookmark.addLink')} tone="primary" onPress={() => setAddOpen(true)} testID="add-bookmark" />
          </View>
        }
      />
      <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.md }}>
        <TextField icon="search" value={query} onChangeText={setQuery} placeholder={tr('bookmark.search')} returnKeyType="search" clearButtonMode="while-editing" testID="bookmark-search" accessibilityLabel={tr('bookmark.searchLabel')} />
      </View>

      <FlatList
        testID="bookmark-list"
        data={list}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ gap: t.spacing.sm, paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxxl + dogClearance }}
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          <EmptyState
            icon="bookmark-outline"
            title={query ? tr('bookmark.noResults') : tr('bookmark.emptyTitle')}
            description={query ? tr('bookmark.searchHint') : tr(ai ? 'bookmark.emptyDesc' : 'bookmark.emptyDescNoAi')}
            action={!query ? <Button label={tr('bookmark.addManual')} variant="secondary" fullWidth={false} onPress={() => setAddOpen(true)} /> : undefined}
          />
        }
        renderItem={({ item }) => (
          <Animated.View entering={FadeIn.duration(200)} layout={rowReflow()}>
            <PressableScale
              testID={`bookmark-${item.id}`}
              accessibilityRole="link"
              accessibilityLabel={`${item.title ?? item.url}, ${item.is_read ? tr('bookmark.read') : tr('bookmark.unread')}`}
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
              <Pressable accessibilityRole="button" accessibilityLabel={tr('bookmark.more')} hitSlop={10} onPress={() => setMenu(item)} testID={`menu-${item.id}`}>
                <Icon name="ellipsis-horizontal" size={20} color={t.colors.textMuted} />
              </Pressable>
            </PressableScale>
          </Animated.View>
        )}
      />

      <Sheet visible={addOpen} onClose={() => setAddOpen(false)} title={tr('bookmark.addLink')} footer={<Button label={tr('common.save')} onPress={add} loading={adding} disabled={!url.trim()} testID="save-bookmark" />}>
        <View style={{ paddingBottom: t.spacing.md }}>
          <TextField value={url} onChangeText={setUrl} placeholder="https://" autoCapitalize="none" autoCorrect={false} keyboardType="url" error={addError} returnKeyType="done" onSubmitEditing={add} autoFocus testID="bookmark-url-input" />
        </View>
      </Sheet>

      <Sheet visible={menu !== null && !moveOpen} onClose={() => setMenu(null)} title={menu?.title ?? tr('bookmark.menuTitle')}>
        {menu ? (
          <View style={{ paddingBottom: t.spacing.md }}>
            <ListRow
              icon={menu.is_read ? 'mail-unread-outline' : 'checkmark-done-outline'}
              title={menu.is_read ? tr('bookmark.markUnread') : tr('bookmark.markRead')}
              onPress={() => {
                void bm.setRead(menu.id, !menu.is_read);
                setMenu(null);
              }}
              testID="menu-toggle-read"
            />
            <Separator />
            <ListRow icon="folder-open-outline" title={tr('bookmark.changeCategory')} subtitle={catName(menu.category_id)} onPress={() => setMoveOpen(true)} testID="menu-move" />
            <Separator />
            <ListRow icon="trash-outline" title={tr('common.delete')} tone="danger" onPress={() => confirmRemove(menu)} testID="menu-delete" />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={moveOpen} onClose={() => setMoveOpen(false)} title={tr('bookmark.pickCategory')}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm, paddingBottom: t.spacing.lg }}>
          <Chip label={tr('bookmark.unsorted')} selected={menu?.category_id === null} onPress={() => finishMove(null)} />
          {bm.categories.map((c) => (
            <Chip key={c.id} label={c.name} selected={menu?.category_id === c.id} onPress={() => finishMove(c.id)} testID={`move-${c.name}`} />
          ))}
        </View>
      </Sheet>

      <CategoryManagerSheet visible={manage} onClose={() => setManage(false)} title={tr('bookmark.categoriesTitle')} categories={bm.categories} onCreate={bm.createCategory} onRename={bm.renameCategory} />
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
  const tr = useTr();
  // a dead or blocked image URL falls back to the letter instead of an empty square
  const [failed, setFailed] = useState<string | null>(null);
  if (bm.thumbnail && failed !== bm.thumbnail) {
    return (
      <Image
        source={{ uri: bm.thumbnail }}
        style={{ width: 64, height: 64, borderRadius: t.radius.md, backgroundColor: t.colors.primarySubtle }}
        contentFit="cover"
        transition={150}
        onError={() => setFailed(bm.thumbnail)}
        accessibilityLabel={tr('bookmark.thumbnail')}
      />
    );
  }
  const letter = (bm.title ?? hostOf(bm.url)).trim().charAt(0).toUpperCase() || '?';
  return (
    <View style={{ width: 64, height: 64, borderRadius: t.radius.md, backgroundColor: t.colors.primarySubtle, alignItems: 'center', justifyContent: 'center' }}>
      <AppText variant="h2" tone="primary">
        {letter}
      </AppText>
    </View>
  );
}
