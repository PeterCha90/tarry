import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WikiNode } from '@tarry/shared';
import { Banner, Button, ConfirmDialog, EmptyState, IconButton, PageHeader, SearchInput, Segmented, Spinner, useToast } from '../../components/ui';
import { useCoreStatus, useWiki } from '../../data/hooks';
import { WikiGraphView } from './WikiGraphView';
import { WikiList } from './WikiList';
import { WikiPanel } from './WikiPanel';
import { forgetBodyKey, KIND_META } from './wikiKinds';

type Mode = 'graph' | 'list';

/** 기억: the Core PC's wiki as a knowledge graph. It lives only on the Core PC, so offline = read disabled. */
export function MemoryScreen() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const wiki = useWiki();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('graph');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toForget, setToForget] = useState<WikiNode | null>(null);
  const { view, graph } = wiki;

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const topics = useMemo(() => nodes.filter((n) => n.kind === 'topic').length, [nodes]);
  const matchIds = useMemo(() => (wiki.results ? new Set(wiki.results.map((n) => n.id)) : null), [wiki.results]);
  const listNodes = wiki.results ? nodes.filter((n) => matchIds?.has(n.id)) : nodes;

  const left = graph?.stats.pending ?? 0;
  const organizing = !!graph && (graph.stats.syncing || left > 0);

  // the open page goes away with the Core (offline or off): there is nothing to read it from
  useEffect(() => {
    if (view.kind === 'offline' || view.kind === 'disabled') setSelectedId(null);
  }, [view.kind]);

  const ready = view.kind === 'ready' && !!graph;
  const empty = ready && nodes.length === 0;

  return (
    <div
      className="page memory-page"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && selectedId && !toForget) setSelectedId(null);
      }}
    >
      <PageHeader
        title={t('nav.memory')}
        actions={<IconButton icon="refresh" label={t('wiki.refresh')} disabled={!wiki.readable || view.kind === 'loading'} onClick={() => void wiki.reload()} />}
      />
      <div className="toolbar">
        <div className="grow"><SearchInput value={wiki.query} onChange={wiki.setQuery} placeholder={t('memory.search')} label={t('memory.search')} disabled={!wiki.readable || empty} /></div>
        <Segmented
          label={t('wiki.viewLabel')}
          value={mode}
          onChange={setMode}
          items={[{ id: 'graph', label: t('wiki.mapLabel') }, { id: 'list', label: t('wiki.listLabel') }]}
        />
        {ready && !empty && (
          <span className="wiki-count muted small">{t('wiki.count', { pages: nodes.length, topics })}</span>
        )}
        {organizing && (
          <span className="wiki-sync small" role="status">
            <Spinner size={12} />
            {left > 0 ? t('wiki.syncingLeft', { count: left }) : t('wiki.syncing')}
          </span>
        )}
      </div>

      {view.kind === 'offline' && (
        <div className="page-scroll">
          <div className="locked" data-testid="memory-offline">
            <EmptyState icon="wifi-off" title={t('memory.offlineTitle')} hint={t('memory.offlineHint', { device: core.coreDeviceName ?? t('settings.nav.core') })} />
          </div>
        </div>
      )}
      {view.kind === 'disabled' && (
        <div className="page-scroll">
          <EmptyState
            icon="memory"
            title={core.memoryEnabled ? t('memory.unavailableTitle') : t('memory.disabledTitle')}
            hint={core.memoryEnabled ? t('memory.unavailableHint') : t('memory.disabledHint')}
            action={
              core.memoryEnabled ? (
                <Button variant="primary" onClick={() => void wiki.reload()}>{t('common.retry')}</Button>
              ) : (
                <Button variant="primary" onClick={() => void core.setMemoryEnabled(true)}>{t('memory.enable')}</Button>
              )
            }
          />
        </div>
      )}
      {view.kind === 'loading' && <div className="page-scroll"><div className="center-pad"><Spinner size={24} /></div></div>}
      {view.kind === 'error' && (
        <div className="page-scroll">
          <Banner tone="danger" icon="alert" title={t('memory.loadFailed')} action={<Button size="sm" onClick={() => void wiki.reload()}>{t('common.retry')}</Button>}>{view.message}</Banner>
        </div>
      )}
      {empty && <div className="page-scroll"><EmptyState icon="memory" title={t('wiki.emptyTitle')} hint={t('wiki.emptyHint')} /></div>}

      {ready && !empty && (
        <div className="wiki-body">
          <div className="wiki-stage">
            {mode === 'graph' ? (
              <WikiGraphView nodes={nodes} edges={edges} selectedId={selectedId} matchIds={matchIds} onSelect={setSelectedId} />
            ) : (
              <div className="wiki-list-scroll">
                {wiki.results && listNodes.length === 0 ? (
                  <EmptyState icon="search" title={t('wiki.noResults')} hint={t('memory.tryOther')} />
                ) : (
                  <WikiList nodes={listNodes} selectedId={selectedId} onSelect={setSelectedId} />
                )}
              </div>
            )}
            {mode === 'graph' && wiki.results && (
              <div className="wg-results card" role="region" aria-label={t('wiki.results', { count: wiki.results.length })}>
                <p className="small muted wg-results-head">{wiki.results.length === 0 ? t('wiki.noResults') : t('wiki.results', { count: wiki.results.length })}</p>
                <ul>
                  {wiki.results.map((n) => (
                    <li key={n.id}>
                      <button type="button" className="wiki-row" onClick={() => setSelectedId(n.id)}>
                        <span className="wiki-dot" style={{ background: KIND_META[n.kind].color }} aria-hidden />
                        <span className="wiki-row-title">{n.title}</span>
                        <span className="muted small">{t(`wiki.kind.${n.kind}`)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {selectedId && (
            <WikiPanel id={selectedId} node={byId.get(selectedId)} onSelect={setSelectedId} onClose={() => setSelectedId(null)} onForget={setToForget} />
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!toForget}
        title={t('wiki.forgetTitle')}
        message={toForget ? t(forgetBodyKey(toForget.kind), { title: toForget.title }) : ''}
        confirmLabel={t('wiki.forgetConfirm')}
        onClose={() => setToForget(null)}
        onConfirm={async () => {
          if (!toForget) return;
          await wiki.forget(toForget.id);
          setSelectedId((cur) => (cur === toForget.id ? null : cur));
          toast.show(t('wiki.forgot'));
        }}
      />
    </div>
  );
}
