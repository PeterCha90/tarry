import { useTranslation } from 'react-i18next';
import { MarkdownText } from '@tarry/a2ui-react';
import type { WikiNode } from '@tarry/shared';
import { Badge, Button, IconButton, Spinner } from '../../components/ui';
import { useWikiPage } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { formatWhen } from '../../lib/format';
import { useTheme } from '../../theme/ThemeProvider';
import { KIND_META } from './wikiKinds';

function Rows({ heading, nodes, onSelect, withSummary }: { heading: string; nodes: WikiNode[]; onSelect: (id: string) => void; withSummary?: boolean }) {
  const { t } = useTranslation();
  if (nodes.length === 0) return null;
  return (
    <section className="wiki-rows">
      <h4>{heading}</h4>
      <ul>
        {nodes.map((n) => (
          <li key={n.id}>
            <button type="button" className="wiki-row" onClick={() => onSelect(n.id)}>
              <span className="wiki-dot" style={{ background: KIND_META[n.kind].color }} aria-hidden />
              <span className="wiki-row-text">
                <span className="wiki-row-title">{n.title}</span>
                {withSummary && n.summary && <span className="wiki-row-sum muted small">{n.summary}</span>}
              </span>
              <span className="muted small">{t(`wiki.kind.${n.kind}`)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface WikiPanelProps {
  id: string;
  /** What the graph already knows about this node, shown while the page loads. */
  node: WikiNode | undefined;
  onSelect: (id: string) => void;
  onClose: () => void;
  onForget: (node: WikiNode) => void;
}

/** The right-hand column: one page with its links and backlinks. */
export function WikiPanel({ id, node, onSelect, onClose, onForget }: WikiPanelProps) {
  const { t, i18n } = useTranslation();
  const native = useNative();
  const { theme } = useTheme();
  const state = useWikiPage(id);
  const shown: WikiNode | undefined = state.status === 'ready' ? state.page : node;
  const when = shown?.updatedAt ? formatWhen(shown.updatedAt) : null;

  return (
    <aside className="wiki-panel card" aria-label={t('wiki.panelLabel', { title: shown?.title ?? '' })} data-testid="wiki-panel">
      <div className="wiki-panel-head">
        <h3>{shown?.title ?? ''}</h3>
        <IconButton icon="x" label={t('wiki.close')} onClick={onClose} />
      </div>
      {shown && (
        <div className="wiki-meta small">
          <Badge>{t(`wiki.kind.${shown.kind}`)}</Badge>
          {shown.topicKind && <Badge tone="info">{t(`wiki.topicKind.${shown.topicKind}`)}</Badge>}
          {when && <time className="muted" dateTime={shown.updatedAt}>{when}</time>}
        </div>
      )}
      {shown?.summary && <p className="wiki-summary">{shown.summary}</p>}

      {state.status === 'loading' && <div className="center-pad"><Spinner size={20} /></div>}
      {state.status === 'error' && <p className="field-error" role="alert">{t('wiki.pageFailed')}: {state.message}</p>}
      {state.status === 'ready' && (
        <>
          {state.page.body.trim() && (
            <div className="wiki-body-md">
              <MarkdownText
                content={state.page.body}
                theme={theme}
                language={i18n.language === 'en' ? 'en' : 'ko'}
                onOpenUrl={(url) => void native.openExternal(url)}
              />
            </div>
          )}
          <Rows heading={t('wiki.links')} nodes={state.page.links} onSelect={onSelect} />
          <Rows heading={t('wiki.backlinks')} nodes={state.page.backlinks} onSelect={onSelect} withSummary={!state.page.body.trim()} />
        </>
      )}
      {shown && (
        <div className="wiki-panel-foot">
          <Button variant="danger" icon="trash" onClick={() => onForget(shown)}>{t('wiki.forget')}</Button>
        </div>
      )}
    </aside>
  );
}
