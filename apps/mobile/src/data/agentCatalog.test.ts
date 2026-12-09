import { catalogFromDevice } from './agentCatalog';

const valid = {
  v: 1,
  commands: [{ name: 'mcp', description: 'Check MCP servers' }],
  skills: [{ name: 'pdf', description: 'PDFs', enabled: true }],
  mcp: [{ name: 'home-assistant', type: 'http', enabled: false }],
};

describe('catalogFromDevice', () => {
  it('returns a valid catalog', () => {
    expect(catalogFromDevice({ agent_catalog: valid })).toEqual(valid);
  });
  it.each([
    ['wrong version', { ...valid, v: 2 }],
    ['skills not an array', { ...valid, skills: 'pdf' }],
    ['null', null],
  ])('gives null for %s', (_n, agent_catalog) => {
    expect(catalogFromDevice({ agent_catalog })).toBeNull();
  });
  it('gives null for a missing column or no device', () => {
    expect(catalogFromDevice({})).toBeNull();
    expect(catalogFromDevice(null)).toBeNull();
  });
});
