import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { agentName, useTr } from '@/i18n';
import { useMessageSearch, useProfile } from '@/data/hooks';
import type { SearchHit } from '@/data/ports';
import { useTheme } from '@/theme';
import { AppText, Card, EmptyState, Icon, PressableScale, TextField } from '@/ui/primitives';
import { formatDateShort } from '@/lib/format';
import { buildSnippet } from './searchSnippet';

/** Wait this long after the last keystroke before asking. */
export const SEARCH_DEBOUNCE_MS = 250;

export type SearchState =
  | { status: 'idle' }
  | { status: 'searching' }
  | { status: 'failed' }
  | { status: 'done'; hits: SearchHit[] };

/**
 * Runs the search for `query` once typing pauses. An answer that arrives after a newer keyword was typed is ignored,
 * so the list always belongs to what the field shows.
 */
export function useSearchResults(query: string): SearchState {
  const { search } = useMessageSearch();
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  const latest = useRef(0);
  const word = query.trim();
  useEffect(() => {
    const mine = ++latest.current;
    if (!word) {
      setState({ status: 'idle' });
      return;
    }
    setState({ status: 'searching' });
    const timer = setTimeout(() => {
      void search(word).then((res) => {
        if (latest.current !== mine) return;
        setState(res.ok ? { status: 'done', hits: res.value } : { status: 'failed' });
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      // the keyword changed (or the screen closed): whatever is still on its way no longer counts
      latest.current++;
    };
  }, [word, search]);
  return state;
}

/** The field at the top of the conversation list. It never takes focus by itself. */
export function SearchField({ value, onChangeText }: { value: string; onChangeText: (text: string) => void }) {
  const t = useTheme();
  const tr = useTr();
  return (
    <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
      <TextField
        testID="conversation-search"
        icon="search"
        value={value}
        onChangeText={onChangeText}
        placeholder={tr('conversations.searchPlaceholder')}
        accessibilityLabel={tr('conversations.searchLabel')}
        returnKeyType="search"
        autoFocus={false}
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="never"
        right={
          value.length > 0 ? (
            <Pressable
              testID="conversation-search-clear"
              accessibilityRole="button"
              accessibilityLabel={tr('conversations.searchClear')}
              onPress={() => onChangeText('')}
              hitSlop={12}
            >
              <Icon name="close-circle" size={18} color={t.colors.textMuted} />
            </Pressable>
          ) : undefined
        }
      />
    </View>
  );
}

/** One hit: where it was said, by whom, when, and the words around the match. */
function ResultRow({ hit, keyword, title, who, onPress }: { hit: SearchHit; keyword: string; title: string; who: string; onPress: () => void }) {
  const t = useTheme();
  const parts = buildSnippet(hit.text, keyword);
  const date = formatDateShort(hit.createdAt);
  const plain = parts.map((p) => p.text).join('');
  return (
    <Card padded={false}>
      <PressableScale
        testID="search-result"
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${who}, ${date}, ${plain}`}
        onPress={onPress}
        style={{ minHeight: 44, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.md, gap: 2 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppText weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
            {title}
          </AppText>
          <AppText variant="caption" tone="muted">
            {date}
          </AppText>
        </View>
        <AppText variant="caption" tone="muted" numberOfLines={1}>
          {who}
        </AppText>
        <AppText numberOfLines={2}>
          {parts.map((p, i) =>
            p.match ? (
              <AppText key={i} weight="bold" style={{ color: t.colors.primary }}>
                {p.text}
              </AppText>
            ) : (
              p.text
            ),
          )}
        </AppText>
      </PressableScale>
    </Card>
  );
}

/** What replaces the conversation rows while the field has text. */
export function SearchResults({
  query,
  titleOf,
  onPick,
}: {
  query: string;
  /** Title of a conversation to show on a hit; null = the conversation is not in the list (its hits are left out). */
  titleOf: (conversationId: string) => string | null;
  onPick: (hit: SearchHit) => void;
}) {
  const t = useTheme();
  const tr = useTr();
  const { agent } = useProfile();
  const state = useSearchResults(query);
  const word = query.trim();

  if (state.status === 'idle' || state.status === 'searching') {
    return (
      <View testID="search-loading" accessibilityRole="progressbar" accessibilityLabel={tr('conversations.searching')} style={{ padding: t.spacing.xl, alignItems: 'center' }}>
        {state.status === 'searching' ? <ActivityIndicator color={t.colors.textMuted} /> : null}
      </View>
    );
  }
  if (state.status === 'failed') {
    return (
      <View testID="search-failed" style={{ padding: t.spacing.xl, alignItems: 'center' }}>
        <AppText tone="muted" style={{ textAlign: 'center' }}>
          {tr('conversations.searchFailed')}
        </AppText>
      </View>
    );
  }
  const rows = state.hits.flatMap((hit) => {
    const title = titleOf(hit.conversationId);
    return title === null ? [] : [{ hit, title }];
  });
  return (
    <FlatList
      testID="search-results"
      accessibilityLabel={tr('conversations.searchResults')}
      data={rows}
      keyExtractor={(r) => r.hit.messageId}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ padding: t.spacing.lg, paddingTop: t.spacing.xs, gap: t.spacing.sm, flexGrow: 1 }}
      ListEmptyComponent={<EmptyState icon="search-outline" title={tr('conversations.searchNone')} />}
      renderItem={({ item }) => (
        <ResultRow
          hit={item.hit}
          keyword={word}
          title={item.title}
          who={item.hit.role === 'user' ? tr('conversations.searchYou') : agentName(agent.name)}
          onPress={() => onPick(item.hit)}
        />
      )}
    />
  );
}
