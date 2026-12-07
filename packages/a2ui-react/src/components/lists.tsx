import { useMemo } from 'react';
import type { ComponentOf } from '@tarry/a2ui';
import { ScopeContext, useDyn, useDynState, useRows } from '../env.js';
import { formatDate, formatNumber, parseDate } from '../format.js';
import { Icon } from '../icons.js';
import { Node } from '../node.js';
import { UiBadge } from '../ui.js';
import { useI18n, type Language } from '../i18n.js';

export function List({ c }: { c: ComponentOf<'List'> }) {
  const items = useDyn<unknown>(c.items);
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;
  return (
    <ul className="a2-list" role="list">
      {list.map((item, i) => (
        <li key={i}>
          <ScopeContext.Provider value={item}>
            <Node id={c.template} />
          </ScopeContext.Provider>
        </li>
      ))}
    </ul>
  );
}

type Column = ComponentOf<'Table'>['columns'][number];

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/**
 * `percent` values are percentage points (12.5 -> "12.5%"), `currency` is KRW, `date` takes ISO
 * strings. Anything that cannot be formatted falls back to its plain text.
 */
export function formatCell(value: unknown, format: Column['format'], lang: Language = 'ko'): string {
  if (value === undefined || value === null) return '';
  const n = num(value);
  switch (format) {
    case 'number':
      return n === undefined ? String(value) : formatNumber(n, undefined, lang);
    case 'percent':
      return n === undefined ? String(value) : `${formatNumber(n, undefined, lang)}%`;
    case 'currency':
      return n === undefined ? String(value) : lang === 'en' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'KRW', maximumFractionDigits: 0 }).format(n) : `${n.toLocaleString('ko-KR', { maximumFractionDigits: 0 })}원`;
    case 'date': {
      const d = parseDate(typeof value === 'string' || typeof value === 'number' ? value : undefined);
      return d ? formatDate(d, lang) : String(value);
    }
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

export function Table({ c }: { c: ComponentOf<'Table'> }) {
  const { tx, lang } = useI18n();
  const allRows = useRows(c.rows);
  const limit = c.maxRows ?? allRows.length;
  const rows = allRows.slice(0, limit);
  const hidden = allRows.length - rows.length;
  const maxima = useMemo(() => {
    const out: Record<string, number> = {};
    for (const col of c.columns) {
      if (col.format !== 'bar') continue;
      out[col.key] = Math.max(0, ...rows.map((r) => num(r[col.key]) ?? 0));
    }
    return out;
  }, [c.columns, rows]);

  if (rows.length === 0) return <p className="a2-muted a2-caption">{tx.noData}</p>;
  return (
    <div className="a2-table-wrap" role="region" aria-label={tx.table} tabIndex={0}>
      <table className="a2-table">
        <thead>
          <tr>
            {c.columns.map((col) => (
              <th key={col.key} scope="col" className={`a2-align-text-${col.align ?? 'left'}`}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {c.columns.map((col) => (
                <td key={col.key} className={`a2-align-text-${col.align ?? (col.format === 'number' || col.format === 'currency' || col.format === 'percent' ? 'right' : 'left')}`}>
                  <Cell value={row[col.key]} col={col} max={maxima[col.key] ?? 0} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {hidden > 0 && <p className="a2-caption a2-muted a2-table-more">{tx.moreRows(hidden)}</p>}
    </div>
  );
}

function Cell({ value, col, max }: { value: unknown; col: Column; max: number }) {
  const { lang } = useI18n();
  if (col.format === 'badge') return value === undefined || value === null ? null : <UiBadge text={String(value)} />;
  if (col.format === 'bar') {
    const n = num(value) ?? 0;
    const pct = max > 0 ? Math.min(100, Math.max(0, (n / max) * 100)) : 0;
    return (
      <span className="a2-bar-cell">
        <span className="a2-bar-track" aria-hidden="true">
          <span className="a2-bar-fill" style={{ width: `${pct}%` }} />
        </span>
        <span className="a2-mono">{formatNumber(n, undefined, lang)}</span>
      </span>
    );
  }
  return <>{formatCell(value, col.format, lang)}</>;
}

type TreeNodeData = { label: string; children?: TreeNodeData[] | undefined };

function TreeItems({ nodes }: { nodes: readonly TreeNodeData[] }) {
  return (
    <ul className="a2-tree">
      {nodes.map((n, i) =>
        n.children && n.children.length > 0 ? (
          <li key={i}>
            <details>
              <summary>{n.label}</summary>
              <TreeItems nodes={n.children} />
            </details>
          </li>
        ) : (
          <li key={i} className="a2-tree-leaf">
            {n.label}
          </li>
        ),
      )}
    </ul>
  );
}

export function TreeList({ c }: { c: ComponentOf<'TreeList'> }) {
  return <TreeItems nodes={c.nodes} />;
}

/** Window of page numbers around the current page: [1, ..., 4, 5, 6, ..., 20]. */
export function pageWindow(page: number, total: number): Array<number | 'gap'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: Array<number | 'gap'> = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(total - 1, page + 1);
  if (from > 2) out.push('gap');
  for (let p = from; p <= to; p++) out.push(p);
  if (to < total - 1) out.push('gap');
  out.push(total);
  return out;
}

export function Pagination({ c }: { c: ComponentOf<'Pagination'> }) {
  const { tx, lang } = useI18n();
  const [rawPage, setPage] = useDynState<number>(c.page);
  const total = Math.max(1, c.total);
  const page = Math.min(total, Math.max(1, Math.round(rawPage ?? 1)));
  return (
    <nav className="a2-pagination" aria-label={tx.pageNav}>
      <button type="button" className="a2-page-btn" aria-label={tx.prevPage} disabled={page <= 1} onClick={() => setPage(page - 1)}>
        <Icon name="chevron-left" size={16} />
      </button>
      {pageWindow(page, total).map((p, i) =>
        p === 'gap' ? (
          <span key={`g${i}`} aria-hidden="true" className="a2-muted">
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            className={`a2-page-btn${p === page ? ' a2-page-on' : ''}`}
            aria-label={tx.pageN(p)}
            {...(p === page ? { 'aria-current': 'page' as const } : {})}
            onClick={() => setPage(p)}
          >
            {p}
          </button>
        ),
      )}
      <button type="button" className="a2-page-btn" aria-label={tx.nextPage} disabled={page >= total} onClick={() => setPage(page + 1)}>
        <Icon name="chevron-right" size={16} />
      </button>
    </nav>
  );
}
