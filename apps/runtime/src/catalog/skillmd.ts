import { parse } from 'yaml';
import { CatalogError } from './types.js';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

export function parseSkillMd(text: string): { name: string; description: string; body: string } {
  const m = FRONTMATTER.exec(text.replace(/^﻿/, ''));
  if (!m) throw new CatalogError('SKILL.md has no frontmatter', 'bad_skill');
  let meta: unknown;
  try {
    meta = parse(m[1] ?? '');
  } catch (e) {
    throw new CatalogError(`SKILL.md frontmatter is not valid YAML: ${e instanceof Error ? e.message : String(e)}`, 'bad_skill');
  }
  const rec = meta && typeof meta === 'object' ? (meta as Record<string, unknown>) : {};
  const name = typeof rec.name === 'string' ? rec.name.trim() : '';
  const description = typeof rec.description === 'string' ? rec.description.trim() : '';
  if (!name) throw new CatalogError('SKILL.md is missing "name"', 'bad_skill');
  if (!description) throw new CatalogError('SKILL.md is missing "description"', 'bad_skill');
  return { name, description, body: (m[2] ?? '').trim() };
}
