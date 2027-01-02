import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../i18n/en';

// jsdom has no layout: these pin the rules that keep two English lines from wrapping badly
describe('wrapping', () => {
  const css = (file: string) => readFileSync(`src/styles/${file}`, 'utf8');

  it('keeps the calendar gate check marks in a column when a point wraps', () => {
    expect(css('app.css')).toMatch(/\.gate-points li \{[^}]*align-items: flex-start;[^}]*text-align: left;/);
    expect(css('app.css')).toMatch(/\.gate-points svg \{[^}]*flex: none;/);
  });

  it('never leaves the last word of the to-do hint alone', () => {
    expect(en.todo.emptyHintNoAi).toMatch(/add\u00a0it\.$/);
    expect(css('base.css')).toMatch(/\.empty p \{[^}]*text-wrap: balance;/);
  });
});
