import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { layoutWikiGraph, type WikiEdge, type WikiNode } from '@tarry/shared';
import { Button, IconButton } from '../../components/ui';
import { adjacency, KIND_META, KIND_ORDER } from './wikiKinds';

interface View { x: number; y: number; k: number }
const MIN_K = 0.15;
const MAX_K = 4;
const FALLBACK = { w: 800, h: 560 };

const radiusOf = (n: WikiNode, degree: number) => (n.kind === 'topic' ? 8 + Math.min(degree, 12) * 1.3 : 6);
const clip = (s: string, max = 14) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

interface NodeDotProps {
  node: WikiNode;
  x: number;
  y: number;
  r: number;
  selected: boolean;
  dim: boolean;
  matched: boolean;
  label: boolean;
  ariaLabel: string;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

const NodeDot = memo(function NodeDot({ node, x, y, r, selected, dim, matched, label, ariaLabel, onSelect, onHover }: NodeDotProps) {
  return (
    <g
      data-node={node.id}
      className={`wg-node${selected ? ' is-selected' : ''}${dim ? ' is-dim' : ''}${matched ? ' is-match' : ''}`}
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-pressed={selected}
      onClick={() => onSelect(node.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(node.id);
        }
      }}
      onPointerEnter={() => onHover(node.id)}
      onPointerLeave={() => onHover(null)}
      onFocus={() => onHover(node.id)}
      onBlur={() => onHover(null)}
    >
      <circle className="wg-hit" r={Math.max(r + 4, 14)} />
      {(selected || matched) && <circle className="wg-ring" r={r + 4} />}
      <circle className="wg-dot" r={r} fill={KIND_META[node.kind].color} />
      {label && (
        <text className="wg-label" y={r + 12} textAnchor="middle" aria-hidden>
          {clip(node.title)}
        </text>
      )}
    </g>
  );
});

export interface WikiGraphViewProps {
  nodes: WikiNode[];
  edges: WikiEdge[];
  selectedId: string | null;
  /** Search hits: matches are ringed and everything else fades back. */
  matchIds: Set<string> | null;
  onSelect: (id: string | null) => void;
}

/** The wiki as an SVG graph. Pan and zoom move one `<g>` directly, so dragging never re-renders the nodes. */
export function WikiGraphView({ nodes, edges, selectedId, matchIds, onSelect }: WikiGraphViewProps) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const [hoverId, setHoverId] = useState<string | null>(null);

  // a re-poll hands over new arrays for the same graph: lay out again only when the ids or links really change
  const nodeKey = useMemo(() => nodes.map((n) => n.id).sort().join('\n'), [nodes]);
  const edgeKey = useMemo(() => edges.map((e) => `${e.from}>${e.to}`).sort().join('\n'), [edges]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => layoutWikiGraph(nodes, edges), [nodeKey, edgeKey]);
  const adj = useMemo(() => adjacency(nodes, edges), [nodes, edges]);

  const apply = useCallback(() => {
    const v = view.current;
    worldRef.current?.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.k})`);
  }, []);

  const size = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? { w: r.width, h: r.height } : FALLBACK;
  };

  const fit = useCallback(() => {
    const { w, h } = size();
    const b = layout.bounds;
    const bw = Math.max(b.maxX - b.minX, 1) + 120;
    const bh = Math.max(b.maxY - b.minY, 1) + 120;
    const k = Math.min(w / bw, h / bh, 1.6);
    view.current = { k, x: w / 2 - ((b.minX + b.maxX) / 2) * k, y: h / 2 - ((b.minY + b.maxY) / 2) * k };
    apply();
  }, [layout, apply]);

  // fit the whole graph when the set of pages changes; a quiet refresh with the same pages keeps the user's pan and zoom
  useLayoutEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeKey]);

  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      const v = view.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
      const f = k / v.k;
      view.current = { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
      apply();
    },
    [apply],
  );
  const zoomCentre = (factor: number) => {
    const { w, h } = size();
    zoomAt(factor, w / 2, h / 2);
  };

  // React registers wheel listeners as passive, so the page would scroll too: attach a plain one
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-node]') || e.button > 0) return;
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: view.current.x, oy: view.current.y, moved: false };
    svgRef.current?.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    view.current = { ...view.current, x: d.ox + dx, y: d.oy + dy };
    apply();
  };
  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    svgRef.current?.releasePointerCapture?.(e.pointerId);
    if (!d.moved) onSelect(null); // a plain click on the background clears the selection
  };

  const small = nodes.length <= 60;
  const active = selectedId ?? hoverId;
  const near = active ? adj.get(active) : undefined;
  const inFocus = (id: string) => !active || id === active || !!near?.has(id);

  return (
    <div className="wg">
      <svg
        ref={svgRef}
        className="wg-svg"
        role="group"
        aria-label={t('wiki.graphLabel')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <g ref={worldRef}>
          <g className="wg-edges" aria-hidden>
            {edges.map((e) => {
              const a = layout.positions[e.from];
              const b = layout.positions[e.to];
              if (!a || !b) return null;
              const hot = !!active && (e.from === active || e.to === active);
              const faded = (!!active && !hot) || (!active && !!matchIds && !(matchIds.has(e.from) || matchIds.has(e.to)));
              return <line key={`${e.from}>${e.to}`} className={`wg-edge${hot ? ' is-hot' : ''}${faded ? ' is-dim' : ''}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
            })}
          </g>
          {nodes.map((n) => {
            const p = layout.positions[n.id];
            if (!p) return null;
            const degree = adj.get(n.id)?.size ?? 0;
            const matched = !!matchIds?.has(n.id);
            const dim = active ? !inFocus(n.id) : !!matchIds && !matched;
            return (
              <NodeDot
                key={n.id}
                node={n}
                x={p.x}
                y={p.y}
                r={radiusOf(n, degree)}
                selected={n.id === selectedId}
                dim={dim}
                matched={matched}
                label={small || n.kind === 'topic' || (!!active && inFocus(n.id)) || matched}
                ariaLabel={t('wiki.nodeLabel', { title: n.title, kind: t(`wiki.kind.${n.kind}`), count: degree })}
                onSelect={onSelect}
                onHover={setHoverId}
              />
            );
          })}
        </g>
      </svg>
      <ul className="wg-legend" aria-label={t('wiki.legend')}>
        {KIND_ORDER.map((k) => (
          <li key={k}>
            <span className="wiki-dot" style={{ background: KIND_META[k].color }} aria-hidden />
            {t(`wiki.kind.${k}`)}
          </li>
        ))}
      </ul>
      <div className="wg-controls">
        <IconButton icon="plus" label={t('wiki.zoomIn')} onClick={() => zoomCentre(1.3)} />
        <IconButton icon="minus" label={t('wiki.zoomOut')} onClick={() => zoomCentre(1 / 1.3)} />
        <Button size="sm" onClick={fit}>{t('wiki.fit')}</Button>
      </div>
    </div>
  );
}
