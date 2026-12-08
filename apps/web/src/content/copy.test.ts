import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { en } from './copy.en';
import { ko } from './copy.ko';
import { DOG_IDS } from './site';
import { TITLE_GLYPHS } from './titleGlyphs';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');

/** Every string in a copy object, with the key it sits under. */
function strings(value: unknown, key = ''): { key: string; text: string }[] {
  if (typeof value === 'string') return [{ key, text: value }];
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, key));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, k));
  return [];
}

describe.each([
  ['ko', ko],
  ['en', en],
])('%s copy', (_name, copy) => {
  it('has no long dashes', () => {
    const bad = strings(copy).filter((s) => /[—–]/.test(s.text));
    expect(bad).toEqual([]);
  });

  it('names every dog', () => {
    expect(copy.dogs.breeds).toHaveLength(DOG_IDS.length);
  });

  it('keeps the hero short enough to fit one screen', () => {
    expect(copy.hero.headline.split('\n')).toHaveLength(2);
    expect(copy.hero.sub.split(/\s+/).length).toBeLessThanOrEqual(30);
  });

  it('has every heading character in the title font (run scripts/build-title-font.py)', () => {
    const headings = strings(copy).filter((s) => /(title|headline)$/i.test(s.key) || s.key === 'brand');
    const missing = [...new Set(headings.flatMap((s) => [...s.text]))].filter((c) => c !== '\n' && !TITLE_GLYPHS.includes(c));
    expect(missing).toEqual([]);
  });
});

it('answers the same questions in both languages', () => {
  expect(en.faq.items).toHaveLength(ko.faq.items.length);
});

it('has the demo film and its stills for both languages', () => {
  for (const locale of [ko.locale, en.locale]) {
    for (const file of [`tarry-${locale}.mp4`, `tarry-${locale}-first.webp`, `tarry-${locale}-done.webp`, `calendar-${locale}.webp`]) {
      expect(existsSync(join(PUBLIC, 'video', file)), file).toBe(true);
    }
  }
});
