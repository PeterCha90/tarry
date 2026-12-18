import { describe, expect, it } from 'vitest';
import { NO_CAPABILITIES } from '../src/catalog/active.js';
import { testConfig } from './helpers/config.js';

describe('config seams for the skill and MCP registry', () => {
  it('defaults engines.allowWrites to true', () => {
    expect(testConfig().engines.allowWrites).toBe(true);
  });

  it('accepts engines.allowWrites: false', () => {
    expect(testConfig({ engines: { allowWrites: false } }).engines.allowWrites).toBe(false);
  });

  it('accepts agentDir and leaves it unset by default', () => {
    expect(testConfig({ agentDir: '/tmp/x' }).agentDir).toBe('/tmp/x');
    expect(testConfig().agentDir).toBeUndefined();
  });

  it('exports empty capabilities', () => {
    expect(NO_CAPABILITIES).toEqual({ pluginRoot: null, skills: [], mcpServers: {}, egoBrowser: false, egoInstalled: false });
  });
});

describe('a null in a config patch', () => {
  it('takes the setting back to its default', async () => {
    const { mergeConfig } = await import('../src/config.js');
    const base = { engines: { claudeModel: 'opus', claudeEffort: 'high', allowWrites: true }, workspaces: ['/w'] };
    expect(mergeConfig(base, { engines: { claudeModel: null, claudeEffort: 'low', codexModel: null } })).toEqual({ engines: { claudeEffort: 'low', allowWrites: true }, workspaces: ['/w'] });
  });
});
