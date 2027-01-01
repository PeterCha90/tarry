import { describe, expect, it } from 'vitest';
import { createPetWindow } from './petWindow';

const small = { x: 500, y: 730, width: 170, height: 170 };
const stage = { x: 100, y: 480, width: 1000, height: 420 };

function fixture(fail = false) {
  const log: string[] = [];
  const window = createPetWindow({
    setFrame: async (f) => {
      log.push(`frame ${f.x} ${f.width}`);
      if (fail) throw new Error('no');
    },
    shift: (a, b) => log.push(`shift ${a} ${b}`),
    painted: async () => void log.push('painted'),
    failed: () => log.push('failed'),
  });
  return { window, log };
}

describe('the window around the dog', () => {
  it('grows once the small window shows the stage where the dog was, and shrinks back the same way', async () => {
    const { window, log } = fixture();
    await window.grow(small, stage, stage.x, () => log.push('draw stage'));
    // In the small window the wide canvas hangs 400 to the left.
    expect(log).toEqual(['shift -400 0', 'draw stage', 'painted', 'frame 100 1000']);
    expect(window.grown).toEqual(stage);
    log.length = 0;
    const end = { ...small, x: 640 };
    await window.shrink(end, () => log.push('draw small'));
    expect(log).toEqual(['shift -540 0', 'frame 640 170', 'painted', 'shift 0 0', 'draw small']);
    expect(window.grown).toBeNull();
  });

  it('a shrink asked for while it still grows comes after it, and the window ends up small', async () => {
    const { window, log } = fixture();
    void window.grow(small, stage, stage.x, () => {});
    expect(window.busy).toBe(true);
    await window.shrink(small, () => log.push('draw small'));
    expect(window.grown).toBeNull();
    expect(log.filter((l) => l.startsWith('frame'))).toEqual(['frame 100 1000', 'frame 500 170']);
    expect(window.busy).toBe(false);
  });

  it('shrinking a small window does nothing', async () => {
    const { window, log } = fixture();
    await window.shrink(small, () => log.push('draw'));
    expect(log).toEqual([]);
  });

  it('goes on after a failure', async () => {
    const { window, log } = fixture(true);
    await window.grow(small, stage, stage.x, () => {});
    await window.shrink(small, () => {});
    expect(log.filter((l) => l === 'failed')).toHaveLength(2);
    expect(window.busy).toBe(false);
  });
});
