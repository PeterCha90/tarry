import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, View } from 'react-native';
import type { WikiNode, WikiPage } from '@tarry/shared';
import { MarkdownText } from '@tarry/a2ui-native';
import { useTr } from '@/i18n';
import { useWiki } from '@/data/hooks';
import { useTheme } from '@/theme';
import { AppText, Badge, Button, IconButton } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { formatWhen } from '@/lib/format';
import { haptic } from '@/native/haptics';
import { bodyWithoutTitle } from './graphMath';
import { kindColor, NODE_KIND_LABEL, TOPIC_KIND_LABEL } from './kinds';
import { WikiNodeRow } from './WikiNodeRow';

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; page: WikiPage };

/** One page of the wiki: title, kind, summary, markdown body, links in both directions, and "잊기". */
export function WikiPagePanel({ node, onSelect, onClose, onForgotten, maxHeight }: { node: WikiNode; onSelect: (id: string) => void; onClose: () => void; onForgotten: () => void; maxHeight: number }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const wiki = useWiki();
  const { page: fetchPage, forget } = wiki;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setLoad({ state: 'loading' });
    void fetchPage(node.id).then((res) => {
      if (!current) return;
      setLoad(res.ok ? { state: 'ready', page: res.value } : { state: 'error', message: res.error });
    });
    return () => {
      current = false;
    };
  }, [node.id, fetchPage, attempt]);

  const body = load.state === 'ready' ? bodyWithoutTitle(load.page.body, load.page.title).trim() : '';
  const shown = load.state === 'ready' ? load.page : node;
  const when = formatWhen(shown.updatedAt);

  const confirmForget = useCallback(() => {
    const body = node.kind === 'chat' ? 'memory.forgetBodyChat' : node.kind === 'topic' ? 'memory.forgetBodyTopic' : 'memory.forgetBodySource';
    Alert.alert(tr('memory.forgetConfirm'), tr(body, { title: node.title }), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('memory.forget'),
        style: 'destructive',
        onPress: async () => {
          const res = await forget(node.id);
          if (res.ok) {
            haptic.warning();
            toast.show({ message: tr('memory.forgotten') });
            onForgotten();
          } else toast.show({ message: res.error, tone: 'danger' });
        },
      },
    ]);
  }, [forget, node.id, node.kind, node.title, onForgotten, toast, tr]);

  const linkSection = (title: string, nodes: WikiNode[], testID: string, withSummary = false) => (
    <View style={{ marginTop: t.spacing.lg }} testID={testID}>
      <AppText variant="label" tone="muted" weight="semibold" style={{ marginBottom: t.spacing.xs }}>
        {title}
      </AppText>
      {nodes.length === 0 ? (
        <AppText variant="label" tone="muted">
          {tr('memory.noLinks')}
        </AppText>
      ) : (
        nodes.map((n) => <WikiNodeRow key={n.id} node={n} onPress={onSelect} showSummary={withSummary} testID={`${testID}-${n.id}`} />)
      )}
    </View>
  );

  return (
    <View
      testID="wiki-panel"
      style={{ maxHeight, backgroundColor: t.colors.surface, borderTopLeftRadius: t.radius.xl, borderTopRightRadius: t.radius.xl, borderColor: t.colors.border, borderWidth: 1, borderBottomWidth: 0, shadowColor: '#000000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: -2 }, elevation: 8 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, paddingLeft: t.spacing.lg, paddingRight: t.spacing.xs, paddingTop: t.spacing.sm }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: kindColor(t, node.kind) }} />
        <AppText variant="h4" weight="semibold" style={{ flex: 1 }} numberOfLines={2} accessibilityRole="header" testID="wiki-panel-title">
          {shown.title}
        </AppText>
        <IconButton name="close" label={tr('memory.closePage')} onPress={onClose} testID="wiki-panel-close" />
      </View>
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, paddingTop: t.spacing.xs }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Badge text={tr(NODE_KIND_LABEL[shown.kind])} />
          {shown.kind === 'topic' && shown.topicKind ? <Badge text={tr(TOPIC_KIND_LABEL[shown.topicKind])} tone="info" /> : null}
          {when ? (
            <AppText variant="caption" tone="muted" testID="wiki-panel-when">
              {tr('memory.updatedAt', { when })}
            </AppText>
          ) : null}
        </View>
        {shown.summary ? (
          <AppText tone="muted" style={{ marginTop: t.spacing.md }}>
            {shown.summary}
          </AppText>
        ) : null}

        {load.state === 'loading' ? (
          <View style={{ paddingVertical: t.spacing.xl, alignItems: 'center' }} testID="wiki-panel-loading">
            <ActivityIndicator color={t.colors.primary} />
            <AppText tone="muted" variant="label" style={{ marginTop: t.spacing.sm }}>
              {tr('memory.pageLoading')}
            </AppText>
          </View>
        ) : null}
        {load.state === 'error' ? (
          <View style={{ paddingVertical: t.spacing.lg, gap: t.spacing.sm }} testID="wiki-panel-error">
            <AppText tone="danger">{tr('memory.pageError')}</AppText>
            <AppText variant="label" tone="muted">
              {load.message}
            </AppText>
            <Button label={tr('common.retry')} variant="secondary" fullWidth={false} onPress={() => setAttempt((n) => n + 1)} testID="wiki-panel-retry" />
          </View>
        ) : null}
        {load.state === 'ready' ? (
          <>
            {body ? (
              <View style={{ marginTop: t.spacing.lg }} testID="wiki-panel-body">
                <MarkdownText content={body} />
              </View>
            ) : null}
            {linkSection(tr('memory.links'), load.page.links, 'wiki-links')}
            {/* a page with no text of its own (a topic) is told by what mentions it */}
            {linkSection(tr('memory.backlinks'), load.page.backlinks, 'wiki-backlinks', !body)}
          </>
        ) : null}

        <Button label={tr('memory.forget')} variant="secondary" icon="trash-outline" onPress={confirmForget} style={{ marginTop: t.spacing.xl }} testID="wiki-forget" />
      </ScrollView>
    </View>
  );
}
