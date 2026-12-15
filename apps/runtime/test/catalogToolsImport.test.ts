import { expect, it } from 'vitest';

// Importing the leaf module first used to throw while handlers.ts and catalogTools.ts imported each other.
it('loads catalogTools before handlers', async () => {
  const mod = await import('../src/tools/catalogTools.js');
  expect(mod.catalogTools.map((t) => t.name)).toContain('install_skill');
  const handlers = await import('../src/tools/handlers.js');
  expect(handlers.TOOL_NAMES).toContain('install_skill');
});
