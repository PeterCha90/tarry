import { describe, expect, it } from 'vitest';
import { resources } from '../i18n';
import { TITLE_GLYPHS } from './titleGlyphs';

// `.page-head h1` uses the title font (a subset of Jua). CSS falls back per glyph, so a missing one would
// show up as a single letter in Pretendard: every page title must be covered.
describe('title font', () => {
  const covered = new Set(TITLE_GLYPHS);
  it.each(['ko', 'en'] as const)('covers every page title in %s (if this fails, run scripts/build-title-font.py)', (lang) => {
    const nav = resources[lang].translation.nav;
    for (const title of Object.values(nav)) {
      const missing = [...title].filter((ch) => !covered.has(ch));
      expect({ title, missing }).toEqual({ title, missing: [] });
    }
  });
});
