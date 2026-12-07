import { describe, expect, it } from 'vitest';
import { clampWidth } from './useColumnWidth';

describe('clampWidth', () => {
  const limits = { min: 200, max: 320 };
  it('keeps widths inside the limits', () => {
    expect(clampWidth(150, limits)).toBe(200);
    expect(clampWidth(400, limits)).toBe(320);
    expect(clampWidth(251.6, limits)).toBe(252);
  });
});
