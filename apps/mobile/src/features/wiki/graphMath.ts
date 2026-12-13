/**
 * The graph's pure geometry. Points are in "local" coordinates (the layout moved so its padded bounds start at
 * 0,0) and a screen point is `t + scale * local`. Nothing here touches React, so jest can check it; the
 * functions the gestures call on the UI thread carry the `worklet` directive.
 */
import type { WikiEdge, WikiNodeKind } from '@tarry/shared';

export interface Transform {
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  w: number;
  h: number;
}

export interface HitPoint {
  id: string;
  x: number;
  y: number;
  /** Drawn radius in local units. */
  r: number;
}

/** A finger needs 44pt; this is its radius. The drawn circle may be smaller, the touch target is not. */
export const MIN_HIT_RADIUS = 22;

export function degrees(edges: ReadonlyArray<WikiEdge>): Map<string, number> {
  const d = new Map<string, number>();
  for (const e of edges) {
    d.set(e.from, (d.get(e.from) ?? 0) + 1);
    d.set(e.to, (d.get(e.to) ?? 0) + 1);
  }
  return d;
}

/** Topics grow with their links (6 to 16 units); source pages are dots of 6. */
export function nodeRadius(kind: WikiNodeKind, degree: number): number {
  return kind === 'topic' ? 6 + Math.min(10, 2 * Math.sqrt(degree)) : 6;
}

/** The node and everything one link away, in either direction. */
export function neighbourSet(edges: ReadonlyArray<WikiEdge>, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (const e of edges) {
    if (e.from === id) out.add(e.to);
    else if (e.to === id) out.add(e.from);
  }
  return out;
}

/** Scale and offset that centre `content` in `view`, never zoomed in past `maxScale`. */
export function fitTransform(content: Size, view: Size, margin = 16, maxScale = 1.6): Transform {
  const cw = Math.max(content.w, 1);
  const ch = Math.max(content.h, 1);
  const raw = Math.min((view.w - 2 * margin) / cw, (view.h - 2 * margin) / ch);
  const scale = Math.min(Math.max(raw, 0.05), maxScale);
  return { scale, x: (view.w - cw * scale) / 2, y: (view.h - ch * scale) / 2 };
}

/** Zoom range around the fitted scale: out to half of it, in to at least 3x on screen. */
export function zoomLimits(fit: number): { min: number; max: number } {
  return { min: fit * 0.5, max: Math.max(fit * 6, 3) };
}

export function clampScale(scale: number, min: number, max: number): number {
  'worklet';
  return Math.min(Math.max(scale, min), max);
}

/** Zooms by `factor` keeping the screen point (cx, cy) where it is. */
export function zoomAbout(tf: Transform, factor: number, cx: number, cy: number, min: number, max: number): Transform {
  'worklet';
  const scale = Math.min(Math.max(tf.scale * factor, min), max);
  const k = scale / tf.scale;
  return { scale, x: cx - (cx - tf.x) * k, y: cy - (cy - tf.y) * k };
}

/** Keeps at least `keep` px of the content on screen so the graph cannot be thrown out of reach. */
export function clampTranslation(x: number, y: number, scale: number, content: Size, view: Size, keep = 64): { x: number; y: number } {
  'worklet';
  const minX = keep - content.w * scale;
  const maxX = view.w - keep;
  const minY = keep - content.h * scale;
  const maxY = view.h - keep;
  return { x: Math.min(Math.max(x, minX), maxX), y: Math.min(Math.max(y, minY), maxY) };
}

/** The node under a tap at screen point (x, y): the nearest one whose touch circle (at least 22pt) holds it. */
export function hitTest(points: ReadonlyArray<HitPoint>, tf: Transform, x: number, y: number, minRadius = MIN_HIT_RADIUS): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const p of points) {
    const d = Math.hypot(tf.x + p.x * tf.scale - x, tf.y + p.y * tf.scale - y);
    if (d <= Math.max(p.r * tf.scale, minRadius) && d < bestDist) {
      best = p.id;
      bestDist = d;
    }
  }
  return best;
}

/** Positions from `layoutWikiGraph` moved into local coordinates, plus the padded size of the whole picture. */
export function toLocal(layout: { positions: Record<string, { x: number; y: number }>; bounds: { minX: number; minY: number; maxX: number; maxY: number } }, pad = 40) {
  const { minX, minY, maxX, maxY } = layout.bounds;
  const points: Record<string, { x: number; y: number }> = {};
  for (const [id, p] of Object.entries(layout.positions)) points[id] = { x: p.x - minX + pad, y: p.y - minY + pad };
  return { points, size: { w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad } };
}

/** The page's markdown without a first line that repeats the page title (the panel already shows it). */
export function bodyWithoutTitle(body: string, title: string): string {
  const m = /^\s*#\s([^\n]*)\n+/.exec(body);
  return m && m[1]!.trim() === title.trim() ? body.slice(m[0].length) : body;
}

/** At most `max` nodes (the best connected first) and the edges between them; unchanged when it already fits. */
export function trimGraph<N extends { id: string }, E extends { from: string; to: string }>(nodes: N[], edges: E[], max: number): { nodes: N[]; edges: E[] } {
  if (nodes.length <= max) return { nodes, edges };
  const deg = degrees(edges);
  const keep = new Set(
    nodes
      .map((n, i) => ({ id: n.id, i, d: deg.get(n.id) ?? 0 }))
      .sort((a, b) => b.d - a.d || a.i - b.i)
      .slice(0, max)
      .map((x) => x.id),
  );
  return { nodes: nodes.filter((n) => keep.has(n.id)), edges: edges.filter((e) => keep.has(e.from) && keep.has(e.to)) };
}

/** A stable key for the shape of a graph: the same nodes and links give the same string. */
export function graphKey(nodes: { id: string }[], edges: { from: string; to: string }[]): string {
  return `${nodes.map((n) => n.id).join('|')}#${edges.map((e) => `${e.from}>${e.to}`).join('|')}`;
}

/** A stable key for the node set alone. */
export function nodeSetKey(nodes: { id: string }[]): string {
  return nodes.map((n) => n.id).sort().join('|');
}

/** Label text kept short enough to sit beside its neighbours. */
export function shortLabel(title: string, max = 12): string {
  const chars = Array.from(title);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : title;
}

/** The drawing is one bitmap: this is the most pixels (per side) it may have, whatever the zoom and density. */
export const MAX_RENDER_PX = 2400;
export const MAX_RENDER_SCALE = 2;

/** How much bigger than its size the picture is drawn: up to 2x for sharp zoom, less when that would pass `MAX_RENDER_PX`. */
export function renderScaleFor(size: { w: number; h: number }): number {
  return Math.min(MAX_RENDER_SCALE, MAX_RENDER_PX / Math.max(size.w, size.h, 1));
}

/** Rough on-screen width of a label: Hangul and other wide scripts take about a full em, Latin about 0.6. */
export function labelWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of Array.from(text)) w += (ch.codePointAt(0) ?? 0) >= 0x1100 ? fontSize : fontSize * 0.6;
  return w;
}

export interface LabelCandidate {
  id: string;
  x: number;
  y: number;
  /** Node radius: the label sits just under the circle. */
  r: number;
  text: string;
  /** Higher keeps its label when two would overlap. */
  priority: number;
}

/**
 * Which labels to draw, and where, so none overlap at this font size (picture units). Greedy by priority, so the
 * selected page and well connected topics keep their names and the rest come back as the user zooms in. A label
 * that would run past the picture's edge is slid inwards instead of being cut off.
 */
export function placeLabels(cands: LabelCandidate[], fontSize: number, size: { w: number; h: number }): Map<string, { x: number; y: number }> {
  const gap = fontSize * 0.25;
  const h = fontSize * 1.3;
  const placed: Array<{ l: number; r: number; t: number; b: number }> = [];
  const out = new Map<string, { x: number; y: number }>();
  const order = [...cands].sort((a, b) => b.priority - a.priority);
  for (const c of order) {
    const w = labelWidth(c.text, fontSize);
    const x = Math.min(Math.max(c.x, w / 2 + 2), Math.max(w / 2 + 2, size.w - w / 2 - 2));
    const top = c.y + c.r;
    const box = { l: x - w / 2 - gap, r: x + w / 2 + gap, t: top - gap, b: top + h + gap };
    if (placed.some((p) => box.l < p.r && box.r > p.l && box.t < p.b && box.b > p.t)) continue;
    placed.push(box);
    out.set(c.id, { x, y: top + fontSize * 1.05 });
  }
  return out;
}
