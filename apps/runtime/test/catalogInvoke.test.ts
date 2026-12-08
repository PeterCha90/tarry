import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunCapabilities } from '../src/catalog/active.js';
import { expandSkillCommand } from '../src/catalog/invoke.js';

const dir = mkdtempSync(join(tmpdir(), 'tarry-invoke-'));
mkdirSync(join(dir, 'pdf'));
writeFileSync(join(dir, 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: PDFs\n---\n\nRead the file first.\n');
const caps: RunCapabilities = { pluginRoot: '/p', skills: [{ name: 'pdf', description: 'PDFs', dir: join(dir, 'pdf') }], mcpServers: {}, egoBrowser: false };

describe('expandSkillCommand', () => {
  it('rewrites per engine', async () => {
    expect(await expandSkillCommand('/pdf sum a.pdf', caps, 'claude-code', 'en')).toBe('Use the Skill tool to run the `tarry-skills:pdf` skill for this request.\n\nsum a.pdf');
    expect(await expandSkillCommand('/pdf sum a.pdf', caps, 'codex', 'ko')).toBe('`pdf` 스킬을 써서 이 요청을 처리해 줘.\n\nsum a.pdf');
    expect(await expandSkillCommand('/pdf sum a.pdf', caps, 'ollama', 'en')).toBe('Follow these skill instructions (pdf):\n\nRead the file first.\n\nRequest:\nsum a.pdf');
  });

  it('leaves unknown names and plain text unchanged', async () => {
    expect(await expandSkillCommand('/nope x', caps, 'codex', 'en')).toBe('/nope x');
    expect(await expandSkillCommand('hello', caps, 'codex', 'en')).toBe('hello');
  });
});
