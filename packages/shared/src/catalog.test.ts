import { describe, expect, it } from 'vitest';
import { AgentCatalogSchema, filterSlashItems, parseSlashCommand, slashQuery, type AgentCatalog } from './catalog.js';

const catalog: AgentCatalog = {
  v: 1,
  commands: [{ name: 'mcp', description: 'List MCP servers' }],
  skills: [
    { name: 'pdf', description: 'Read PDFs', enabled: true },
    { name: 'docx', description: 'Word files, also pdf export', enabled: true },
    { name: 'xlsx', description: 'Spreadsheets', enabled: false },
  ],
  mcp: [],
};

describe('slashQuery', () => {
  it('extracts the command word being typed', () => {
    expect(slashQuery('/pd')).toBe('pd');
    expect(slashQuery('/')).toBe('');
    expect(slashQuery('/pdf x')).toBeNull();
    expect(slashQuery('hi')).toBeNull();
    expect(slashQuery(' /x')).toBeNull();
  });
});

describe('filterSlashItems', () => {
  it('orders commands, then name matches, then description matches', () => {
    expect(filterSlashItems(catalog, '').map((i) => i.name)).toEqual(['mcp', 'docx', 'pdf']);
    expect(filterSlashItems(catalog, 'pd').map((i) => i.name)).toEqual(['pdf', 'docx']);
    expect(filterSlashItems(catalog, '').some((i) => i.name === 'xlsx')).toBe(false);
    expect(filterSlashItems(null, '')).toEqual([]);
  });
});

describe('parseSlashCommand', () => {
  it('parses name and rest', () => {
    expect(parseSlashCommand('/pdf  read this')).toEqual({ name: 'pdf', rest: 'read this' });
    expect(parseSlashCommand('  /PDF ')).toEqual({ name: 'pdf', rest: '' });
    expect(parseSlashCommand('pdf')).toBeNull();
    expect(parseSlashCommand('/')).toBeNull();
  });
});

describe('AgentCatalogSchema', () => {
  it('accepts v1 and rejects v2', () => {
    expect(AgentCatalogSchema.safeParse(catalog).success).toBe(true);
    expect(AgentCatalogSchema.safeParse({ ...catalog, v: 2 }).success).toBe(false);
  });
});
