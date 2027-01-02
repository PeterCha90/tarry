import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { en } from './copy.en';
import { ko } from './copy.ko';
import { DOG_IDS } from './site';
import { TITLE_GLYPHS } from './titleGlyphs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, '..', '..', 'public');
const LEGAL = join(HERE, 'legal');

/** Every string in a copy object, with the key it sits under. */
function strings(value: unknown, key = ''): { key: string; text: string }[] {
  if (typeof value === 'string') return [{ key, text: value }];
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, key));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, k));
  return [];
}

describe.each([
  ['ko', ko, /AI를 켜/],
  ['en', en, /AI is optional|turn AI on/i],
])('%s copy', (_name, copy, turnOnAi) => {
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

  it('does not promise kept files, a quota or pairing', () => {
    const bad = strings(copy).filter((s) => /1\s?GB|지울 때까지|until you delete|QR|페어링|pairing/i.test(s.text));
    expect(bad).toEqual([]);
  });

  it('introduces AI as something you can turn on', () => {
    expect(strings(copy).some((s) => turnOnAi.test(s.text))).toBe(true);
  });
});

it.each(['ko', 'en'])('the %s privacy page says the server keeps files 48 hours and previews pass through it', (lang) => {
  const text = readFileSync(join(LEGAL, `privacy.${lang}.mdx`), 'utf8');
  expect(text).toMatch(lang === 'ko' ? /48시간/ : /48 hours/);
  expect(text).not.toMatch(/1\s?GB/);
  expect(text).toMatch(lang === 'ko' ? /미리보기/ : /preview/i);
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
