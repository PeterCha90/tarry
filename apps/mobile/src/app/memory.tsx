import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, FlatList, SectionList, useWindowDimensions, View } from 'react-native';
import { Redirect, router, useIsFocused } from 'expo-router';
import type { WikiNode } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useCoreStatus, useWiki } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Banner, Button, Card, EmptyState, IconButton, Screen, ScreenHeader, TextField } from '@/ui/primitives';
import { Segmented } from '@/ui/Segmented';
import { KIND_ORDER, NODE_KIND_LABEL } from '@/features/wiki/kinds';
import { WikiGraphView } from '@/features/wiki/WikiGraphView';
import { WikiNodeRow } from '@/features/wiki/WikiNodeRow';
import { WikiPagePanel } from '@/features/wiki/WikiPagePanel';

type ViewMode = 'graph' | 'list';
const POLL_MS = 10_000;
/** Polls in a row where `pending` did not go down before the screen stops asking. */
const MAX_STALLED_POLLS = 3;

/** Memory belongs to the AI: without it there is nothing to show. */
export default function MemoryRoute() {
  return useCoreStatus().aiEnabled === false ? <Redirect href="/todo" /> : <MemoryScreen />;
}

/** The wiki's pages as a knowledge graph (or a list), with search and a detail panel. Everything runs as jobs on the Core PC. */
function MemoryScreen() {
  const t = useTheme();
  const tr = useTr();
  const wiki = useWiki();
  const { load, search } = wiki;
  const { height } = useWindowDimensions();
  const [mode, setMode] = useState<ViewMode>('graph');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [found, setHits] = useState<WikiNode[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchRun = useRef(0);

  useEffect(() => {
    void load();
  }, [load]);

  // a screen reader gets the list first: the graph is a picture
  useEffect(() => {
    let current = true;
    void AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => current && on && setMode('list'))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  // search: debounced like before; a late answer for an older query is dropped
  useEffect(() => {
    const q = query.trim();
    const run = ++searchRun.current;
    if (!q) {
      setHits(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    const id = setTimeout(async () => {
      const res = await search(q);
      if (run !== searchRun.current) return;
      setSearching(false);
      if (res.ok) {
        setHits(res.value);
        setSearchError(null);
      } else {
        setHits([]);
        setSearchError(res.error);
      }
    }, 350);
    return () => clearTimeout(id);
  }, [query, search]);

  // while the Core is still organizing, look again now and then
  // (only while the screen is in front, and not forever when the Core makes no progress)
  const focused = useIsFocused();
  const [stalled, setStalled] = useState(false);
  const progress = useRef<{ last: number | null; flat: number }>({ last: null, flat: 0 });
  const stats = wiki.stats;
  useEffect(() => {
    if (!stats) return;
    const p = progress.current;
    if (p.last !== null && stats.pending >= p.last) p.flat += 1;
    else p.flat = 0;
    p.last = stats.pending;
    setStalled(p.flat >= MAX_STALLED_POLLS);
  }, [stats]);
  // coming back to the screen starts a fresh count
  useEffect(() => {
    if (!focused) return;
    progress.current = { last: null, flat: 0 };
    setStalled(false);
  }, [focused]);
  const catchingUp = wiki.status === 'ready' && !!stats && (stats.syncing || stats.pending > 0);
  useEffect(() => {
    if (!catchingUp || !focused || stalled) return;
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [catchingUp, focused, stalled, load]);

  // a page forgotten since the search no longer counts as a hit
  const hits = useMemo(() => (found ? found.filter((h) => wiki.nodes.some((n) => n.id === h.id)) : null), [found, wiki.nodes]);
  const selected = useMemo(() => wiki.nodes.find((n) => n.id === selectedId) ?? null, [wiki.nodes, selectedId]);
  const highlightIds = useMemo(() => (hits ? new Set(hits.map((h) => h.id)) : null), [hits]);
  const sections = useMemo(
    () =>
      KIND_ORDER.map((kind) => ({ kind, title: tr(NODE_KIND_LABEL[kind]), data: wiki.nodes.filter((n) => n.kind === kind) })).filter((s) => s.data.length > 0),
    [wiki.nodes, tr],
  );
  const select = useCallback((id: string | null) => setSelectedId(id), []);
  const close = useCallback(() => setSelectedId(null), []);

  const hasGraph = wiki.nodes.length > 0 && (wiki.status === 'ready' || wiki.status === 'loading' || wiki.status === 'offline' || wiki.status === 'error');
  const panelMax = Math.round(height * 0.55);

  const stateView = () => {
    switch (wiki.status) {
      case 'offline':
        return hasGraph ? null : (
          <EmptyState icon="cloud-offline-outline" title={tr('memory.offlineTitle')} description={tr('memory.offlineBody')} action={<Button label={tr('common.retry')} variant="secondary" fullWidth={false} onPress={() => void load()} testID="memory-retry" />} />
        );
      case 'unavailable':
        return <EmptyState icon="construct-outline" title={tr('memory.unavailableTitle')} description={tr('memory.unavailableBody')} />;
      case 'error':
        return hasGraph ? null : (
          <EmptyState icon="alert-circle-outline" title={tr('memory.errorTitle')} description={wiki.error ?? tr('memory.errorBody')} action={<Button label={tr('common.retry')} variant="secondary" fullWidth={false} onPress={() => void load()} testID="memory-retry" />} />
        );
      case 'idle':
      case 'loading':
        return hasGraph ? null : (
          <View style={{ padding: t.spacing.xxxl, alignItems: 'center' }}>
            <ActivityIndicator color={t.colors.primary} />
            <AppText tone="muted" style={{ marginTop: t.spacing.md }}>
              {tr('memory.loading')}
            </AppText>
          </View>
        );
      case 'ready':
        return wiki.nodes.length === 0 ? <EmptyState icon="sparkles-outline" title={tr('memory.wikiEmptyTitle')} description={tr('memory.wikiEmptyBody')} /> : null;
    }
  };

  const searchResults = (
    <View testID="wiki-results" style={{ gap: t.spacing.xs }}>
      <AppText variant="label" tone="muted" weight="semibold" style={{ paddingHorizontal: t.spacing.md }}>
        {searching ? tr('memory.loading') : searchError ? tr('memory.searchFailed') : tr('memory.results', { count: hits?.length ?? 0 })}
      </AppText>
      {searchError ? (
        <AppText variant="label" tone="danger" style={{ paddingHorizontal: t.spacing.md }}>
          {searchError}
        </AppText>
      ) : null}
      {hits && hits.length === 0 && !searchError && !searching ? (
        <AppText tone="muted" style={{ paddingHorizontal: t.spacing.md }}>
          {tr('memory.noResults')}
        </AppText>
      ) : null}
    </View>
  );

  const sync = stats && (stats.pending > 0 ? tr('memory.syncing', { count: stats.pending }) : stats.syncing ? tr('memory.syncingNow') : null);

  return (
    <Screen edges={['top', 'bottom']} testID="memory-screen">
      <ScreenHeader
        title={tr('memory.title')}
        subtitle={tr('memory.subtitle')}
        left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />}
        right={<IconButton name="refresh" label={tr('memory.refresh')} onPress={() => void load()} testID="memory-refresh" />}
      />
      <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm, gap: t.spacing.sm }}>
        <TextField icon="search" value={query} onChangeText={setQuery} placeholder={tr('memory.search')} returnKeyType="search" clearButtonMode="while-editing" testID="memory-search" accessibilityLabel={tr('memory.search')} />
        <Banner tone="info" icon="lock-closed-outline" text={tr('memory.privacy')} />
        {stats ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: t.spacing.sm }}>
            <AppText variant="caption" tone="muted" testID="wiki-counts">
              {tr('memory.counts', { pages: stats.sources + stats.topics, topics: stats.topics })}
            </AppText>
            {sync ? (
              <View testID="wiki-sync">
                <Badge text={sync} tone="info" icon="sync-outline" />
              </View>
            ) : null}
          </View>
        ) : null}
        {hasGraph ? (
          <Segmented
            label={tr('memory.viewLabel')}
            kind="tab"
            value={mode}
            onChange={setMode}
            items={[
              { id: 'graph', label: tr('memory.viewGraph'), testID: 'wiki-view-graph' },
              { id: 'list', label: tr('memory.viewList'), testID: 'wiki-view-list' },
            ]}
          />
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        {stateView()}
        {hasGraph ? (
          mode === 'graph' ? (
            <View style={{ flex: 1 }}>
              {hits ? (
                <Card style={{ marginHorizontal: t.spacing.lg, marginBottom: t.spacing.sm, maxHeight: 220 }} padded={false}>
                  <FlatList
                    testID="wiki-search-list"
                    data={hits}
                    keyExtractor={(n) => n.id}
                    ListHeaderComponent={searchResults}
                    renderItem={({ item }) => <WikiNodeRow node={item} onPress={select} selected={item.id === selectedId} testID={`wiki-hit-${item.id}`} />}
                    contentContainerStyle={{ padding: t.spacing.sm }}
                    keyboardShouldPersistTaps="handled"
                  />
                </Card>
              ) : null}
              <WikiGraphView nodes={wiki.nodes} edges={wiki.edges} selectedId={selected?.id ?? null} highlightIds={highlightIds} onSelect={select} />
            </View>
          ) : hits ? (
            <FlatList
              testID="wiki-search-list"
              data={hits}
              keyExtractor={(n) => n.id}
              ListHeaderComponent={searchResults}
              renderItem={({ item }) => <WikiNodeRow node={item} onPress={select} selected={item.id === selectedId} showSummary testID={`wiki-hit-${item.id}`} />}
              contentContainerStyle={{ padding: t.spacing.lg, paddingBottom: selected ? panelMax + t.spacing.lg : t.spacing.lg }}
              keyboardShouldPersistTaps="handled"
            />
          ) : (
            <SectionList
              testID="wiki-list"
              sections={sections}
              keyExtractor={(n) => n.id}
              stickySectionHeadersEnabled={false}
              initialNumToRender={60}
              renderSectionHeader={({ section }) => (
                <AppText variant="label" tone="muted" weight="semibold" style={{ marginTop: t.spacing.lg, marginBottom: t.spacing.xs, marginLeft: t.spacing.xs }} accessibilityRole="header">
                  {`${section.title} ${section.data.length}`}
                </AppText>
              )}
              renderItem={({ item }) => <WikiNodeRow node={item} onPress={select} selected={item.id === selectedId} showSummary />}
              contentContainerStyle={{ padding: t.spacing.lg, paddingTop: 0, paddingBottom: selected ? panelMax + t.spacing.lg : t.spacing.lg }}
            />
          )
        ) : null}
        {selected ? (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
            <WikiPagePanel node={selected} onSelect={select} onClose={close} onForgotten={close} maxHeight={panelMax} />
          </View>
        ) : null}
      </View>
    </Screen>
  );
}
