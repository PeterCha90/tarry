import { describe, expect, it } from 'vitest';
import { parseAgentCatalog } from './agentCatalog';

describe('parseAgentCatalog', () => {
  const valid = { v: 1, commands: [{ name: 'mcp', description: 'x' }], skills: [{ name: 'pdf', description: 'y', enabled: true }], mcp: [] };
  it('returns the catalog for a valid column', () => {
    expect(parseAgentCatalog(valid)).toEqual(valid);
  });
  it.each([null, undefined, 'x', { v: 2 }, { ...valid, skills: [{ name: 'pdf' }] }])('returns null for %j', (raw) => {
    expect(parseAgentCatalog(raw)).toBeNull();
  });
});
