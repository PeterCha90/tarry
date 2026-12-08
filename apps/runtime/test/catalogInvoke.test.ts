import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunCapabilities } from '../src/catalog/active.js';
import { expandSkillCommand } from '../src/catalog/invoke.js';

const dir = mkdtempSync(join(tmpdir(), 'tarry-invoke-'));
mkdirSync(join(dir, 'pdf'));
writeFileSync(join(dir, 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: PDFs\n---\n\nRead the file first.\n');
const caps: RunCapabilities = { pluginRoot: '/p', skills: [{ name: 'pdf', description: 'PDFs', dir: join(dir, 'pdf') }], mcpServers: {}, egoBrowser: false, egoInstalled: false };

mkdirSync(join(dir, 'big'));
writeFileSync(join(dir, 'big', 'SKILL.md'), `---\nname: big\ndescription: B\n---\n\n${'x'.repeat(40_000)}`);
const bigCaps: RunCapabilities = { ...caps, skills: [{ name: 'big', description: 'B', dir: join(dir, 'big') }] };

mkdirSync(join(dir, 'emoji'));
writeFileSync(join(dir, 'emoji', 'SKILL.md'), `---\nname: emoji\ndescription: E\n---\n\n${'x'.repeat(31_999)}😀${'y'.repeat(100)}`);
const emojiCaps: RunCapabilities = { ...caps, skills: [{ name: 'emoji', description: 'E', dir: join(dir, 'emoji') }] };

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

  it('has no dangling request line or trailing blank lines without a request', async () => {
    expect(await expandSkillCommand('/pdf', caps, 'claude-code', 'en')).toBe('Use the Skill tool to run the `tarry-skills:pdf` skill for this request.');
    expect(await expandSkillCommand('/pdf', caps, 'codex', 'ko')).toBe('`pdf` 스킬을 써서 이 요청을 처리해 줘.');
    expect(await expandSkillCommand('/pdf', caps, 'ollama', 'en')).toBe('Follow these skill instructions (pdf):\n\nRead the file first.');
  });

  it('clips a long SKILL.md body for Ollama and says so', async () => {
    const out = await expandSkillCommand('/big go', bigCaps, 'ollama', 'en');
    expect(out).toContain('x'.repeat(32_000) + '\n(skill instructions cut here');
    expect(out).not.toContain('x'.repeat(32_001));
    expect(out.endsWith('Request:\ngo')).toBe(true);
  });

  it('does not split a surrogate pair when it clips', async () => {
    const out = await expandSkillCommand('/emoji go', emojiCaps, 'ollama', 'en');
    expect(out).toContain('x'.repeat(31_999) + '\n(skill instructions cut here');
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
