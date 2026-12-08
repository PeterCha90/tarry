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
const MAX_BODY_CHARS = 32_000;

/** A cut inside a surrogate pair would leave a lone half, which is not valid text. */
function clipBody(text: string): string {
  const cut = text.slice(0, MAX_BODY_CHARS);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export async function expandSkillCommand(text: string, caps: RunCapabilities, engine: Engine, lang: Language): Promise<string> {
  const cmd = parseSlashCommand(text);
  if (!cmd) return text;
  const skill = caps.skills.find((s) => s.name === cmd.name);
  if (!skill) return text;
  const params = { name: skill.name, rest: cmd.rest };
  if (engine === 'claude-code') return rt(lang, 'skillRunClaude', params).trimEnd();
  if (engine === 'codex') return rt(lang, 'skillRunCodex', params).trimEnd();
  try {
    const full = parseSkillMd(await readFile(join(skill.dir, 'SKILL.md'), 'utf8')).body;
    const body = full.length > MAX_BODY_CHARS ? `${clipBody(full)}\n${rt(lang, 'skillBodyClipped')}` : full;
    return rt(lang, cmd.rest ? 'skillRunOllama' : 'skillRunOllamaBare', { ...params, body });
  } catch {
    return text;
  }
}
