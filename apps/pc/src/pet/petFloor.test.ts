import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOG_HEIGHT, floorOverlap } from './petFloor';

describe('how much of the window lies where the dog walks', () => {
  const area = { x: 0, y: 25, width: 1440, height: 800 }; // floor at 825

  it('is all of the dog for a maximised window', () => {
    expect(floorOverlap({ x: 0, y: 25, width: 1440, height: 800 }, area, 160)).toBe(160);
  });
  it('is what the window reaches into', () => {
    expect(floorOverlap({ x: 100, y: 100, width: 900, height: 600 }, area, 160)).toBe(35); // 700 against 665
    expect(floorOverlap({ x: 100, y: 100, width: 900, height: 500 }, area, 160)).toBe(0);
  });
  it('is nothing on another monitor, beside or below', () => {
    expect(floorOverlap({ x: 1500, y: 25, width: 1440, height: 800 }, area, 160)).toBe(0);
    expect(floorOverlap({ x: -900, y: 25, width: 900, height: 800 }, area, 160)).toBe(0);
    expect(floorOverlap({ x: 0, y: 900, width: 1440, height: 800 }, area, 160)).toBe(0);
  });
  it('goes on below the dog for a window that hangs under the floor', () => {
    // the window's bottom is 100 px under the floor: the dog walks from 260 to 100 px above it
    expect(floorOverlap({ x: 0, y: 25, width: 1440, height: 900 }, area, 160)).toBe(260);
  });
  it('is never more than 40 % of the window', () => {
    expect(floorOverlap({ x: 0, y: 500, width: 900, height: 600 }, area, 160)).toBe(240);
  });
  it('is 160 px for a grown dog', () => {
    expect(DOG_HEIGHT).toBe(160);
  });
});

/** Fixed rules that need no room for the dog, and why. */
const NO_ROOM_NEEDED: Record<string, string> = {
  '.drop-overlay': 'a full-screen tint while files are dragged over the window; it takes no clicks',
  '.titlebar-drag': 'the strip at the top of the window',
};
/** The dog's own page: it stands on the floor itself. */
const DOG_PAGE = new Set(['pet/PetDog.tsx', 'pet/PetMenu.tsx']);

const files = (extension: RegExp) =>
  (readdirSync('src', { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => extension.test(f) && !/\.test\./.test(f));

const rules = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }));

describe('everything fixed to the window leaves the floor free', () => {
  const fixed = files(/\.css$/).flatMap((file) => rules(readFileSync(`src/${file}`, 'utf8')).filter((r) => /position:\s*fixed/.test(r.body)).map((r) => ({ ...r, file })));

  it('finds the fixed rules', () => {
    expect(fixed.map((r) => r.selector)).toEqual(expect.arrayContaining(['.modal-backdrop', '.toasts', '.menu-list']));
  });

  it.each(fixed.map((r) => [r.selector, r.file, r.body] as const))('%s (%s)', (selector, _file, body) => {
    if (NO_ROOM_NEEDED[selector]) return;
    expect(body).toContain('var(--pet-floor');
  });

  it('has no fixed element styled in the code of Tarry’s window', () => {
    const inCode = files(/\.tsx?$/).filter((file) => !DOG_PAGE.has(file) && /position:\s*['"]?fixed/.test(readFileSync(`src/${file}`, 'utf8')));
    expect(inCode).toEqual([]);
  });

  it('keeps the shell, the dialogs, the width handle and the side menu out of the strip', () => {
    const all = files(/\.css$/).flatMap((file) => rules(readFileSync(`src/${file}`, 'utf8')));
    const of = (selector: string) => all.filter((r) => r.selector === selector).map((r) => r.body).join(' ');
    expect(of('.shell')).toContain('padding-bottom: var(--pet-floor, 0px)');
    expect(of('.modal')).toMatch(/max-height: calc\([^;]*var\(--pet-floor, 0px\)/);
    expect(of('.col-resize-sidebar')).toContain('bottom: var(--pet-floor, 0px)');
    // a low window with a floor: the menu scrolls instead of being cut off
    expect(of('.nav')).toContain('overflow-y: auto');
  });
});
