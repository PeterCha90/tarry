import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest runs from the package directory.
const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');

/** The declarations of every rule whose selector list ends with `selector`. */
function rule(selector: string): string {
  const found: string[] = [];
  for (let at = css.indexOf(`\n${selector} {`); at > -1; at = css.indexOf(`\n${selector} {`, at + 1)) {
    found.push(css.slice(at, css.indexOf('}', at)));
  }
  expect(found.length, `no rule for ${selector}`).toBeGreaterThan(0);
  return found.join('\n');
}

// The PC app loads a reset with `ol, ul { list-style: none }` (it comes with the chat surfaces). A list style the
// editor leaves to the browser's defaults disappears there: the text is indented but has no bullet.
describe('the editor does not depend on the browser defaults a host reset removes', () => {
  it('bullets and numbers are spelled out', () => {
    expect(rule('.np-root ul')).toMatch(/list-style:\s*disc/);
    expect(rule('.np-root ol')).toMatch(/list-style:\s*decimal/);
    expect(rule('.np-root li')).toMatch(/display:\s*list-item/);
  });

  it('headings, paragraphs and lists set their own size, weight and spacing', () => {
    expect(css).toMatch(/\.np-root h1,\n\.np-root h2,\n\.np-root h3 \{[^}]*font-weight:\s*700/);
    expect(rule('.np-root h1')).toMatch(/font-size:/);
    expect(css).toMatch(/\.np-root ul,\n\.np-root ol \{[^}]*padding-left:/);
  });
});

describe('underline and bold code', () => {
  it('underline and bold code are spelled out', () => {
    expect(rule('.np-root u')).toMatch(/text-decoration:\s*underline/);
    expect(css).toMatch(/\.np-root strong,\n\.np-root strong code \{[^}]*font-weight:\s*700/);
  });
});
