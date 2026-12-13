import { useTranslation } from 'react-i18next';
import type { WikiNode } from '@tarry/shared';
import { formatWhen } from '../../lib/format';
import { KIND_META, KIND_ORDER } from './wikiKinds';

/** The graph's pages as a list, grouped by kind. Every row is a button, so it works by keyboard alone. */
export function WikiList({ nodes, selectedId, onSelect }: { nodes: WikiNode[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="wiki-list">
      {KIND_ORDER.map((kind) => {
        const group = nodes.filter((n) => n.kind === kind);
        if (group.length === 0) return null;
        return (
          <section key={kind} aria-label={t(`wiki.kind.${kind}`)}>
            <h4 className="wiki-group">
              <span className="wiki-dot" style={{ background: KIND_META[kind].color }} aria-hidden />
              {t(`wiki.kind.${kind}`)} <span className="muted">{group.length}</span>
            </h4>
            <ul className="wiki-items">
              {group.map((n) => {
                const when = n.updatedAt ? formatWhen(n.updatedAt) : null;
                return (
                  <li key={n.id}>
                    <button type="button" className="wiki-item card" aria-current={n.id === selectedId} onClick={() => onSelect(n.id)}>
                      <span className="wiki-item-title">{n.title}</span>
                      {n.summary && <span className="wiki-item-sum muted">{n.summary}</span>}
                      {when && <time className="muted small" dateTime={n.updatedAt}>{when}</time>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
