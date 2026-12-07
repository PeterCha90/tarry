import { describe, expect, it } from 'vitest';
import { scrollTopForDrag, thumbGeometry } from './scrollThumb';

describe('thumbGeometry', () => {
  it('has no thumb when the content fits', () => {
    expect(thumbGeometry(400, 400, 0, 380).scrollable).toBe(false);
  });
  it('sizes the thumb by the visible share and moves it with the scroll position', () => {
    const top = thumbGeometry(1000, 400, 0, 400);
    expect(top.height).toBe(160);
    expect(top.top).toBe(0);
    const end = thumbGeometry(1000, 400, 600, 400);
    expect(end.top).toBe(240); // rail 400 - thumb 160
  });
  it('keeps a minimum thumb size on very long content', () => {
    expect(thumbGeometry(100_000, 400, 0, 400).height).toBe(32);
  });
});

describe('scrollTopForDrag', () => {
  it('maps thumb movement to content movement and clamps', () => {
    // range 600, free rail 240: 1px of thumb = 2.5px of content
    expect(scrollTopForDrag(0, 40, 1000, 400, 400, 160)).toBe(100);
    expect(scrollTopForDrag(500, 400, 1000, 400, 400, 160)).toBe(600);
    expect(scrollTopForDrag(100, -400, 1000, 400, 400, 160)).toBe(0);
  });
});
