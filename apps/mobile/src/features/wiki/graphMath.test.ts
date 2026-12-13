import { shortLabel, placeLabels, labelWidth, bodyWithoutTitle, graphKey, nodeSetKey, renderScaleFor, trimGraph, clampScale, clampTranslation, degrees, fitTransform, hitTest, MIN_HIT_RADIUS, neighbourSet, nodeRadius, toLocal, zoomAbout, zoomLimits } from './graphMath';

const edges = [
  { from: 'a', to: 't' },
  { from: 'b', to: 't' },
  { from: 'c', to: 'u' },
];

describe('graph math', () => {
  it('counts links and grows topics with them', () => {
    const d = degrees(edges);
    expect(d.get('t')).toBe(2);
    expect(d.get('a')).toBe(1);
    expect(nodeRadius('topic', 9)).toBeGreaterThan(nodeRadius('topic', 1));
    expect(nodeRadius('topic', 10_000)).toBeLessThanOrEqual(16);
    expect(nodeRadius('memo', 5)).toBe(6);
  });

  it('finds a node and its neighbours in either direction', () => {
    expect([...neighbourSet(edges, 't')].sort()).toEqual(['a', 'b', 't']);
    expect([...neighbourSet(edges, 'a')].sort()).toEqual(['a', 't']);
    expect([...neighbourSet(edges, 'lonely')]).toEqual(['lonely']);
  });

  it('fits the content in the view, centred, without zooming in too far', () => {
    const tf = fitTransform({ w: 400, h: 200 }, { w: 400, h: 600 }, 20);
    expect(tf.scale).toBeCloseTo(360 / 400);
    expect(tf.x).toBeCloseTo(20);
    expect(tf.y).toBeCloseTo((600 - 200 * tf.scale) / 2);
    expect(fitTransform({ w: 10, h: 10 }, { w: 400, h: 600 }).scale).toBe(1.6);
    expect(fitTransform({ w: 0, h: 0 }, { w: 0, h: 0 }).scale).toBeGreaterThan(0);
  });

  it('limits zoom around the fitted scale', () => {
    const { min, max } = zoomLimits(0.5);
    expect(min).toBe(0.25);
    expect(max).toBe(3);
    expect(clampScale(10, min, max)).toBe(3);
    expect(clampScale(0.01, min, max)).toBe(0.25);
  });

  it('zooms about a point that stays put, within the limits', () => {
    const tf = { x: 10, y: 20, scale: 1 };
    const z = zoomAbout(tf, 2, 100, 100, 0.25, 3);
    expect(z.scale).toBe(2);
    // the local point that was under (100,100) is still there
    const local = { x: (100 - tf.x) / tf.scale, y: (100 - tf.y) / tf.scale };
    expect(z.x + local.x * z.scale).toBeCloseTo(100);
    expect(z.y + local.y * z.scale).toBeCloseTo(100);
    expect(zoomAbout(tf, 100, 0, 0, 0.25, 3).scale).toBe(3);
  });

  it('keeps part of the graph on screen', () => {
    const c = { w: 300, h: 300 };
    const v = { w: 400, h: 600 };
    expect(clampTranslation(5000, 5000, 1, c, v, 64)).toEqual({ x: 336, y: 536 });
    expect(clampTranslation(-5000, -5000, 1, c, v, 64)).toEqual({ x: -236, y: -236 });
    expect(clampTranslation(10, 10, 1, c, v, 64)).toEqual({ x: 10, y: 10 });
  });

  it('hits the nearest node and gives small dots a 44pt target', () => {
    const points = [
      { id: 'dot', x: 100, y: 100, r: 4 },
      { id: 'near', x: 120, y: 100, r: 4 },
      { id: 'far', x: 300, y: 300, r: 4 },
    ];
    const tf = { x: 0, y: 0, scale: 1 };
    expect(hitTest(points, tf, 100 + MIN_HIT_RADIUS - 1, 100)).toBe('near');
    expect(hitTest(points, tf, 98, 100)).toBe('dot');
    expect(hitTest(points, tf, 200, 200)).toBeNull();
    // the target is in screen points: zoomed out, a 20-unit gap is 5pt and both are inside the circle
    expect(hitTest(points, { x: 0, y: 0, scale: 0.25 }, 25, 25)).toBe('dot');
    // a big topic is hit across its drawn radius when zoomed in
    expect(hitTest([{ id: 'big', x: 0, y: 0, r: 16 }], { x: 0, y: 0, scale: 3 }, 40, 0)).toBe('big');
  });

  it('moves the layout into local coordinates with padding', () => {
    const { points, size } = toLocal({ positions: { a: { x: -10, y: 5 }, b: { x: 30, y: 25 } }, bounds: { minX: -10, minY: 5, maxX: 30, maxY: 25 } }, 10);
    expect(points).toEqual({ a: { x: 10, y: 10 }, b: { x: 50, y: 30 } });
    expect(size).toEqual({ w: 60, h: 40 });
  });

  it('drops the leading title heading from a page body', () => {
    expect(bodyWithoutTitle('# 제목\n\n> 요약\n\n본문', '제목')).toBe('> 요약\n\n본문');
    expect(bodyWithoutTitle('본문만', '제목')).toBe('본문만');
    expect(bodyWithoutTitle('## 소제목\n본문', '제목')).toBe('## 소제목\n본문');
  });

  it('keeps a memo\'s own heading when it is not the page title', () => {
    expect(bodyWithoutTitle('# 다른 제목\n\n본문', '제목')).toBe('# 다른 제목\n\n본문');
  });

  it('never draws the picture past the bitmap limit, at any size', () => {
    expect(renderScaleFor({ w: 500, h: 300 })).toBe(2);
    for (const side of [1200, 2400, 5000, 9000]) {
      const k = renderScaleFor({ w: side, h: side / 2 });
      expect(side * k).toBeLessThanOrEqual(2400 + 1e-6);
    }
    expect(renderScaleFor({ w: 4800, h: 100 })).toBeCloseTo(0.5);
  });

  it('trims to the best connected nodes and the edges among them', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
    const e = [
      { from: 'a', to: 'c' },
      { from: 'b', to: 'c' },
      { from: 'd', to: 'c' },
      { from: 'a', to: 'b' },
    ];
    const t = trimGraph(nodes, e, 3);
    expect(t.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(t.edges).toEqual([e[0], e[1], e[3]]);
    expect(trimGraph(nodes, e, 10).nodes).toBe(nodes);
  });

  it('keys a graph by its pages and links, and a page set by its ids alone', () => {
    const n = [{ id: 'a' }, { id: 'b' }];
    const e = [{ from: 'a', to: 'b' }];
    expect(graphKey([...n], [...e])).toBe(graphKey(n, e));
    expect(graphKey(n, [])).not.toBe(graphKey(n, e));
    expect(nodeSetKey([...n].reverse())).toBe(nodeSetKey(n));
  });

  it('shortens long labels', () => {
    expect(shortLabel('짧은 제목')).toBe('짧은 제목');
    expect(shortLabel('아주아주아주아주 긴 제목입니다')).toBe('아주아주아주아주 긴 …');
    expect(Array.from(shortLabel('아주아주아주아주 긴 제목입니다')).length).toBe(12);
  });
});

describe('placeLabels', () => {
  const size = { w: 400, h: 400 };
  it('drops the lower-priority label when two would overlap', () => {
    const got = placeLabels(
      [
        { id: 'a', x: 100, y: 100, r: 5, text: '장보기 목록', priority: 1 },
        { id: 'b', x: 120, y: 102, r: 5, text: '이마트', priority: 9 },
      ],
      11,
      size,
    );
    expect([...got.keys()]).toEqual(['b']);
  });
  it('keeps both when they are far apart', () => {
    const got = placeLabels(
      [
        { id: 'a', x: 100, y: 100, r: 5, text: '장보기 목록', priority: 1 },
        { id: 'b', x: 300, y: 300, r: 5, text: '이마트', priority: 9 },
      ],
      11,
      size,
    );
    expect(got.size).toBe(2);
  });
  it('slides a label inside the picture instead of cutting it off at the edge', () => {
    const got = placeLabels([{ id: 'a', x: 3, y: 100, r: 5, text: '제주도 렌터카 추천', priority: 1 }], 11, size);
    const w = labelWidth('제주도 렌터카 추천', 11);
    expect(got.get('a')!.x - w / 2).toBeGreaterThanOrEqual(0);
  });
});
