import { describe, expect, it } from 'vitest';
import { dogView } from './dogView';

describe('dogView', () => {
  it('draws dogs of any size equally long', () => {
    expect(dogView(170, 2.6).unit * 2.6).toBeCloseTo(dogView(170, 1.3).unit * 1.3);
    expect(dogView(170, 2.6).unit * 2.6).toBeLessThan(170);
  });

  it('finds the point under the pointer: right is right, up is up', () => {
    const view = dogView(170, 2.6);
    expect(view.pointAt(85, 85)).toMatchObject({ x: 0, y: view.middle });
    expect(view.pointAt(170, 85).x).toBeGreaterThan(1);
    expect(view.pointAt(85, 0).y).toBeGreaterThan(view.middle);
  });
});
