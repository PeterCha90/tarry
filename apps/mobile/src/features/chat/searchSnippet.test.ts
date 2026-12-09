import { buildSnippet } from './searchSnippet';

describe('buildSnippet', () => {
  it('marks every match, ignoring case', () => {
    expect(buildSnippet('Milk and milk', 'MILK')).toEqual([
      { text: 'Milk', match: true },
      { text: ' and ', match: false },
      { text: 'milk', match: true },
    ]);
  });
  it('cuts around the first match with an ellipsis in front', () => {
    const parts = buildSnippet(`${'가'.repeat(60)}우유${'나'.repeat(300)}`, '우유');
    expect(parts[0]?.text.startsWith('…')).toBe(true);
    expect(parts.some((p) => p.match && p.text === '우유')).toBe(true);
    expect(parts.map((p) => p.text).join('').length).toBeLessThan(170);
  });
  it('collapses whitespace and treats the keyword as plain text', () => {
    expect(buildSnippet('a  b\nc (d)', '(d)')).toEqual([
      { text: 'a b c ', match: false },
      { text: '(d)', match: true },
    ]);
  });
});
