import { describe, expect, it } from 'vitest';
import { freeViewport, placeMenu } from './Menu';

const viewport = { width: 1000, height: 700 };
const menu = { width: 168, height: 80 };

describe('placeMenu', () => {
  it('opens under the button with the right edges lined up', () => {
    expect(placeMenu({ top: 100, bottom: 128, right: 600 }, menu, viewport)).toEqual({ top: 132, left: 432 });
  });

  it('stays inside the window when the button is near the left edge', () => {
    // a tile in the first column: lining the right edges up would put half of the menu outside
    expect(placeMenu({ top: 100, bottom: 128, right: 120 }, menu, viewport).left).toBe(8);
  });

  it('stays inside the window when the button is near the right edge', () => {
    expect(placeMenu({ top: 100, bottom: 128, right: 998 }, menu, viewport).left).toBe(1000 - 168 - 8);
  });

  it('opens upwards when there is no room below', () => {
    expect(placeMenu({ top: 640, bottom: 668, right: 600 }, menu, viewport).top).toBe(640 - 4 - 80);
  });

  it('keeps a menu taller than the space on either side inside the window', () => {
    expect(placeMenu({ top: 40, bottom: 68, right: 600 }, { width: 168, height: 660 }, viewport).top).toBe(700 - 660 - 8);
  });
});

describe('freeViewport', () => {
  it('ends where the dog’s floor begins, so a menu near it opens upwards', () => {
    expect(freeViewport().height).toBe(window.innerHeight);
    document.documentElement.style.setProperty('--pet-floor', '160px');
    const viewport = freeViewport();
    expect(viewport.height).toBe(window.innerHeight - 160);
    const button = { top: viewport.height - 60, bottom: viewport.height - 32, right: 600 };
    expect(placeMenu(button, menu, viewport).top).toBe(button.top - 4 - 80);
    document.documentElement.style.removeProperty('--pet-floor');
  });
});
