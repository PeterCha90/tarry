import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, FlatList, Keyboard, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { BlurView } from 'expo-blur';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTr } from '@/i18n';
import { usePorts } from '@/data/provider';
import { useConversations } from '@/data/hooks';
import { setActiveConversation, setFocusMessage, useAppState } from '@/state/app';
import type { SearchHit } from '@/data/ports';
import { SearchField, SearchResults } from '@/features/chat/MessageSearch';
import { useTheme } from '@/theme';
import { AppText, Button, Card, EmptyState, Icon, IconButton, PressableScale, Screen, ScreenHeader } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { formatAgo } from '@/lib/format';
import { haptic } from '@/native/haptics';

/** The list takes this share of the width; the chat stays visible, blurred, in the rest. */
export const DRAWER_WIDTH = 0.9;
const OPEN_MS = 260;
const CLOSE_MS = 220;

/**
 * CHAT-8: switch, start and delete conversations (deletion syncs to every device).
 * Shown as a drawer from the right over the chat (transparent modal): tap the blurred strip or swipe right to close.
 */
export default function Conversations() {
  const t = useTheme();
  const tr = useTr();
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const panelW = Math.round(width * DRAWER_WIDTH);

  // 0 = open, panelW = off-screen right
  const tx = useSharedValue(reduced ? 0 : panelW);
  const shade = useSharedValue(0);
  useEffect(() => {
    const ease = Easing.out(Easing.cubic);
    tx.value = withTiming(0, { duration: reduced ? 0 : OPEN_MS, easing: ease });
    shade.value = withTiming(1, { duration: reduced ? 120 : OPEN_MS, easing: ease });
    // open once on mount; width changes mid-animation are not worth restarting for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // slide out, then pop; the timer (not the animation callback) pops so a dropped frame can't strand the screen
  const closing = useRef(false);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    const ease = Easing.in(Easing.cubic);
    const ms = reduced ? 120 : CLOSE_MS;
    tx.value = withTiming(reduced ? 0 : panelW, { duration: reduced ? 0 : ms, easing: ease });
    shade.value = withTiming(0, { duration: ms, easing: ease });
    setTimeout(() => router.back(), ms);
  }, [panelW, reduced, shade, tx]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [close]);

  // drag right to close; vertical drags fail fast so the list keeps scrolling
  const drag = usePanGesture({
    activeOffsetX: 12,
    failOffsetX: -12,
    failOffsetY: [-14, 14],
    onUpdate: (e) => {
      tx.value = Math.max(0, e.translationX);
      shade.value = 1 - tx.value / panelW;
    },
    onDeactivate: (e) => {
      if (!e.canceled && (tx.value > panelW * 0.3 || e.velocityX > 700)) {
        scheduleOnRN(close);
      } else {
        tx.value = withSpring(0, { damping: 26, stiffness: 260 });
        shade.value = withTiming(1, { duration: 150 });
      }
    },
  });

  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }] }));
  const shadeStyle = useAnimatedStyle(() => ({ opacity: shade.value }));

  const toast = useToast();
  const { chat } = usePorts();
  const { conversations, createConversation } = useConversations();
  const { activeConversationId } = useAppState();
  const currentId = activeConversationId ?? conversations.find((c) => c.kind !== 'notes')?.id;

  // typing in the search field swaps the conversation rows for the messages that match
  const [query, setQuery] = useState('');
  const searching = query.trim().length > 0;
  const titleOf = (id: string): string | null => {
    const c = conversations.find((x) => x.id === id);
    if (!c) return null;
    // 보관소 has no message view any more, so a hit there would lead nowhere: its messages are left out of the results
    if (c.kind === 'notes') return null;
    return c.title || tr('conversations.newConversation');
  };
  const openHit = (hit: SearchHit) => {
    Keyboard.dismiss();
    setFocusMessage({ conversationId: hit.conversationId, messageId: hit.messageId, createdAt: hit.createdAt });
    setActiveConversation(hit.conversationId);
    close();
  };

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
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, shadeStyle]}>
        {/* Android has no cross-screen blur: BlurView falls back to a translucent tint there */}
        <BlurView intensity={40} tint={t.isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel={tr('common.close')} testID="conversations-backdrop" />
      </Animated.View>
      <GestureDetector gesture={drag}>
        <Animated.View
          testID="conversations-drawer"
          style={[
            styles.panel,
            { width: panelW, backgroundColor: t.colors.bg, borderTopLeftRadius: t.radius.xl, borderBottomLeftRadius: t.radius.xl },
            panelStyle,
          ]}
        >
    <Screen edges={['top', 'bottom']} style={{ backgroundColor: 'transparent' }}>
      <ScreenHeader
        title={tr('conversations.title')}
        left={<IconButton name="close" label={tr('common.close')} onPress={close} testID="close-conversations" />}
        right={
          <IconButton
            name="add"
            label={tr('conversations.newConversation')}
            tone="primary"
            testID="new-conversation"
            onPress={async () => {
              const c = await createConversation();
              setActiveConversation(c.id);
              close();
            }}
          />
        }
      />
      <SearchField value={query} onChangeText={setQuery} />
      {searching ? (
        <SearchResults query={query} titleOf={titleOf} onPick={openHit} />
      ) : (
      <FlatList
        data={conversations}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.sm }}
        ListEmptyComponent={<EmptyState icon="chatbubbles-outline" title={tr('conversations.emptyTitle')} description={tr('conversations.emptyDesc')} />}
        // only 보관소 left: still invite the user to start a chat
        ListFooterComponent={conversations.length > 0 && conversations.every((c) => c.kind === 'notes') ? <EmptyState icon="chatbubbles-outline" title={tr('conversations.noneYet')} description={tr('conversations.emptyDesc')} /> : undefined}
        renderItem={({ item }) => item.kind === 'notes' ? (
          // 보관소: pinned first, notes-to-self, cannot be deleted
          <Card padded={false}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={tr('conversations.notesLabel')}
              testID="notes-conversation"
              onPress={() => {
                setActiveConversation(item.id);
                close();
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.spacing.lg }}
            >
              {/* decorative: the row's label already says 보관소 */}
              <View testID="notes-emoji" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <AppText style={{ fontSize: 22, lineHeight: 28 }}>🗄️</AppText>
              </View>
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
                close();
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
      )}
    </Screen>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: -4, height: 0 },
    elevation: 16,
  },
});
