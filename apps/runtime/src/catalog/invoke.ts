import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSlashCommand, type Engine, type Language } from '@tarry/shared';
import { rt } from '../i18n.js';
import type { RunCapabilities } from './active.js';
import { parseSkillMd } from './skillmd.js';

/**
 * `/<skill> request` becomes a prompt the chosen engine acts on. Anything that is not an enabled skill
 * (unknown name, disabled, unreadable SKILL.md) is returned unchanged so the engine just sees what was typed.
 */
export async function expandSkillCommand(text: string, caps: RunCapabilities, engine: Engine, lang: Language): Promise<string> {
  const cmd = parseSlashCommand(text);
  if (!cmd) return text;
  const skill = caps.skills.find((s) => s.name === cmd.name);
  if (!skill) return text;
  const params = { name: skill.name, rest: cmd.rest };
  if (engine === 'claude-code') return rt(lang, 'skillRunClaude', params);
  if (engine === 'codex') return rt(lang, 'skillRunCodex', params);
  try {
    const { body } = parseSkillMd(await readFile(join(skill.dir, 'SKILL.md'), 'utf8'));
    return rt(lang, 'skillRunOllama', { ...params, body });
  } catch {
    return text;
  }
}
