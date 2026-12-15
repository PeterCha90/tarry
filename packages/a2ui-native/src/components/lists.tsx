import { memo, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { isBinding } from '@tarry/a2ui';
import { radius, spacing } from '@tarry/shared/tokens';
import { ScopeContext, useDyn, useRenderer, useUiState, type Scope } from '../context.js';
import { displayValue, formatDateKo, formatNumber, parseDateLike } from '../format.js';
import { RenderNode } from '../node.js';
import { textStyle, themedStyles, sans } from '../theme.js';
import type { NodeProps } from '../types.js';
import { IconGlyph, Touch } from '../ui.js';
import { useI18n, type Language } from '../i18n.js';

const PAGE_SIZE = 20;

const useStyles = themedStyles((t) => ({
  more: { alignSelf: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.lg, minHeight: 44, justifyContent: 'center' },
  moreText: textStyle(t, 'label', { color: t.colors.primary, fontFamily: sans.semibold }),
  table: { borderWidth: 1, borderColor: t.colors.border, borderRadius: radius.sm, overflow: 'hidden' },
  headRow: { flexDirection: 'row', backgroundColor: t.colors.surfaceSunken },
  row: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: t.colors.border },
  cell: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center' },
  headText: textStyle(t, 'label', { fontFamily: sans.semibold, color: t.colors.textMuted }),
  cellText: textStyle(t, 'label', { color: t.colors.text }),
  barTrack: { height: 6, borderRadius: 3, backgroundColor: t.colors.surfaceSunken, marginTop: 2 },
  barFill: { height: 6, borderRadius: 3, backgroundColor: t.colors.primary },
  pageBtn: {
    minWidth: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  pageActive: { backgroundColor: t.colors.primary, borderColor: t.colors.primary },
  treeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 36 },
}));

function ShowMore({ remaining, onPress }: { remaining: number; onPress: () => void }) {
  const { tx } = useI18n();
  const { s } = useStyles();
  if (remaining <= 0) return null;
  return (
    <Touch onPress={onPress} label={tx.showMoreLabel(remaining)} style={s.more}>
      <Text style={s.moreText}>{tx.showMore(remaining)}</Text>
    </Touch>
  );
}

// ---- List -----------------------------------------------------------------

export const List = memo(function List({ c, depth }: NodeProps<'List'>) {
  const raw = useDyn<unknown>(c.items);
  const items = useMemo(() => (Array.isArray(raw) ? raw : []), [raw]);
  const [shown, setShown] = useUiState(c.id, 'shown', PAGE_SIZE);
  const scopes = useMemo<Scope[]>(() => items.map((item, i) => ({ item, key: String(i) })), [items]);
  return (
    <View style={{ gap: spacing.sm }} accessibilityRole="list">
      {scopes.slice(0, shown).map((scope) => (
        <ScopeContext.Provider key={scope.key} value={scope}>
          <RenderNode id={c.template} depth={depth + 1} />
        </ScopeContext.Provider>
      ))}
      <ShowMore remaining={items.length - shown} onPress={() => setShown(shown + PAGE_SIZE)} />
    </View>
  );
});

// ---- Table ------------------------------------------------------------------

type Format = 'text' | 'number' | 'percent' | 'currency' | 'date' | 'badge' | 'bar';

export function formatCell(value: unknown, format: Format, lang: Language = 'ko'): string {
  if (value === null || value === undefined) return '-';
  const n = typeof value === 'number' ? value : Number(value);
  switch (format) {
    case 'number':
      return Number.isFinite(n) ? formatNumber(n) : displayValue(value, lang);
    case 'percent':
      return Number.isFinite(n) ? `${formatNumber(n, 1)}%` : displayValue(value, lang);
    case 'currency':
      return Number.isFinite(n) ? lang === 'en' ? `₩${formatNumber(n, 0)}` : `${formatNumber(n, 0)}원` : displayValue(value, lang);
    case 'date': {
      const d = parseDateLike(String(value));
      return d ? formatDateKo(d, undefined, lang) : displayValue(value, lang);
    }
    default:
      return displayValue(value, lang);
  }
}

export const Table = memo(function Table({ c }: NodeProps<'Table'>) {
  const { tx, lang } = useI18n();
  const { t, s } = useStyles();
  const raw = useDyn<unknown>(c.rows);
  const rows = useMemo(
    () => (Array.isArray(raw) ? (raw.filter((r) => typeof r === 'object' && r !== null) as Record<string, unknown>[]) : []),
    [raw],
  );
  const initial = c.maxRows ?? PAGE_SIZE;
  const [shown, setShown] = useUiState(c.id, 'shown', initial);
  const colWidth = c.columns.length <= 2 ? 150 : 112;

  const barMax = useMemo(() => {
    const out: Record<string, number> = {};
    for (const col of c.columns) {
      if (col.format !== 'bar') continue;
      out[col.key] = Math.max(0, ...rows.map((r) => (Number.isFinite(Number(r[col.key])) ? Number(r[col.key]) : 0)));
    }
    return out;
  }, [c.columns, rows]);

  if (rows.length === 0) return <Text style={textStyle(t, 'label', { color: t.colors.textMuted })}>{tx.noData}</Text>;
  return (
    <View style={{ gap: spacing.xs }} accessibilityRole="list">
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator>
        <View style={s.table}>
          <View style={s.headRow}>
            {c.columns.map((col) => (
              <View key={col.key} style={[s.cell, { width: colWidth }]}>
                <Text style={[s.headText, { textAlign: col.align ?? 'left' }]}>{col.label}</Text>
              </View>
            ))}
          </View>
          {rows.slice(0, shown).map((row, ri) => (
            <View key={ri} style={s.row} accessible accessibilityLabel={c.columns.map((col) => `${col.label} ${formatCell(row[col.key], col.format ?? 'text', lang)}`).join(', ')}>
              {c.columns.map((col) => {
                const fmt = col.format ?? 'text';
                const align = col.align ?? (fmt === 'number' || fmt === 'currency' || fmt === 'percent' ? 'right' : 'left');
                const text = formatCell(row[col.key], fmt, lang);
                return (
                  <View key={col.key} style={[s.cell, { width: colWidth }]}>
                    {fmt === 'badge' ? (
                      <View style={{ alignSelf: align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start', backgroundColor: t.tones.neutral.bg, borderColor: t.tones.neutral.border, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.sm }}>
                        <Text style={[s.cellText, { color: t.tones.neutral.fg, fontFamily: sans.semibold }]}>{text}</Text>
                      </View>
                    ) : (
                      <>
                        <Text style={[s.cellText, { textAlign: align }]}>{text}</Text>
                        {fmt === 'bar' ? (
                          <View style={s.barTrack}>
                            <View
                              style={[
                                s.barFill,
                                {
                                  width: `${barMax[col.key] ? Math.min(100, (Math.max(0, Number(row[col.key]) || 0) / (barMax[col.key] as number)) * 100) : 0}%`,
                                },
                              ]}
                            />
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
      <ShowMore remaining={rows.length - shown} onPress={() => setShown(shown + PAGE_SIZE)} />
    </View>
  );
});

// ---- TreeList -------------------------------------------------------------------

type TreeNodeData = { label: string; children?: TreeNodeData[] };

function TreeItem({ node, path, componentId, level }: { node: TreeNodeData; path: string; componentId: string; level: number }) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const [open, setOpen] = useUiState(componentId, `open:${path}`, level === 0);
  const hasChildren = !!node.children?.length;
  return (
    <View>
      <Touch
        disabled={!hasChildren}
        onPress={() => setOpen(!open)}
        label={hasChildren ? tx.nodeState(node.label, open) : node.label}
        style={[s.treeRow, { paddingLeft: level * spacing.lg }]}
      >
        <View style={{ width: 20, alignItems: 'center' }}>
          {hasChildren ? <IconGlyph name={open ? 'chevron-down' : 'chevron-right'} size={16} color={t.colors.textMuted} /> : <Text style={{ fontFamily: sans.regular, color: t.colors.textMuted }}>•</Text>}
        </View>
        <Text style={textStyle(t, 'body', { flex: 1 })}>{node.label}</Text>
      </Touch>
      {hasChildren && open
        ? node.children?.map((child, i) => (
            <TreeItem key={`${path}/${i}`} node={child} path={`${path}/${i}`} componentId={componentId} level={level + 1} />
          ))
        : null}
    </View>
  );
}

export const TreeList = memo(function TreeList({ c }: NodeProps<'TreeList'>) {
  return (
    <View accessibilityRole="list">
      {c.nodes.map((n, i) => (
        <TreeItem key={i} node={n} path={String(i)} componentId={c.id} level={0} />
      ))}
    </View>
  );
});

// ---- Pagination ---------------------------------------------------------------------

/** Page numbers to show: at most 5, centred on `page`. */
export function pageWindow(page: number, totalPages: number, size = 5): number[] {
  const count = Math.min(size, totalPages);
  let start = Math.max(1, page - Math.floor(count / 2));
  if (start + count - 1 > totalPages) start = Math.max(1, totalPages - count + 1);
  return Array.from({ length: count }, (_, i) => start + i);
}

export const Pagination = memo(function Pagination({ c }: NodeProps<'Pagination'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const { store, surfaceId } = useRenderer();
  const bound = useDyn<unknown>(c.page);
  const [local, setLocal] = useState(typeof c.page === 'number' ? c.page : 1);
  const totalPages = Math.max(1, c.total);
  const rawPage = isBinding(c.page) ? bound : local;
  const page = Math.min(totalPages, Math.max(1, typeof rawPage === 'number' && Number.isFinite(rawPage) ? Math.round(rawPage) : 1));
  const go = (n: number) => {
    const next = Math.min(totalPages, Math.max(1, n));
    if (isBinding(c.page)) store.setData(surfaceId, c.page.path, next);
    else setLocal(next);
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs }} accessibilityRole="adjustable" accessibilityLabel={tx.pageOf(totalPages, page)}>
      <Touch onPress={() => go(page - 1)} disabled={page <= 1} label={tx.prevPage} style={s.pageBtn}>
        <IconGlyph name="chevron-left" size={18} color={t.colors.text} />
      </Touch>
      {pageWindow(page, totalPages).map((n) => (
        <Touch key={n} onPress={() => go(n)} selected={n === page} label={tx.pageN(n)} style={[s.pageBtn, n === page ? s.pageActive : null]}>
          <Text style={textStyle(t, 'label', { color: n === page ? t.colors.primaryText : t.colors.text, fontFamily: sans.semibold })}>{n}</Text>
        </Touch>
      ))}
      <Touch onPress={() => go(page + 1)} disabled={page >= totalPages} label={tx.nextPage} style={s.pageBtn}>
        <IconGlyph name="chevron-right" size={18} color={t.colors.text} />
      </Touch>
    </View>
  );
});
