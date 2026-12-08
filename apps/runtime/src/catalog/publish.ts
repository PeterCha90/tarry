import { isDeepStrictEqual } from 'node:util';
import { AgentCatalogSchema, type AgentCatalog, type CatalogView, type Json, type Language } from '@tarry/shared';
import { rt } from '../i18n.js';
import { errMessage, type Logger } from '../log.js';
import type { Sb } from '../supabase.js';
import type { Catalog } from './registry.js';

const DESC_MAX = 200;
const clip = (s: string) => (s.length > DESC_MAX ? s.slice(0, DESC_MAX) : s);

/** Names, types and flags only: no URLs, commands, args, env or headers ever reach the device row. */
export function toAgentCatalog(view: CatalogView, lang: Language): AgentCatalog {
  const out: AgentCatalog = {
    v: 1,
    commands: [{ name: 'mcp', description: rt(lang, 'cmdMcp') }],
    // The schema has no "missing" flag, so a skill whose folder is gone must not look selectable.
    skills: view.skills
      .filter((s) => !s.missing)
      .map((s) => ({ name: s.name, description: clip(s.description), enabled: s.enabled })),
    mcp: view.mcp.map((m) => ({ name: m.name, type: m.type, enabled: m.enabled })),
  };
  return AgentCatalogSchema.parse(out);
}

export function startCatalogPublisher(o: {
  catalog: Catalog;
  sb: Sb;
  deviceId: string;
  lang: () => Promise<Language>;
  log: Logger;
  debounceMs?: number;
}): () => void {
  const debounceMs = o.debounceMs ?? 1000;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;
  let last: AgentCatalog | undefined;

  async function publish(): Promise<void> {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        try {
          const next = toAgentCatalog(await o.catalog.list(), await o.lang());
          if (stopped || isDeepStrictEqual(next, last)) continue;
          const { error } = await o.sb.from('devices').update({ agent_catalog: next as unknown as Json }).eq('id', o.deviceId);
          if (error) throw new Error(error.message);
          last = next;
        } catch (e) {
          if (!stopped) o.log.debug('agent catalog publish failed', { error: errMessage(e) });
        }
      } while (again && !stopped);
    } finally {
      running = false;
    }
  }

  const unsubscribe = o.catalog.onChange(() => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => void publish(), debounceMs);
  });
  void publish();

  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
  };
}
