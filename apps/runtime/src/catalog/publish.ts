import { isDeepStrictEqual } from 'node:util';
import { AgentCatalogSchema, type AgentCatalog, type CatalogView, type Json, type Language } from '@tarry/shared';
import { rt } from '../i18n.js';
import { errMessage, type Logger } from '../log.js';
import type { Sb } from '../supabase.js';
import type { Catalog } from './registry.js';

const DESC_MAX = 200;
const MAX_SKILLS = 200;
const MAX_MCP = 50;

// Postgres jsonb rejects lone surrogates and U+0000, which would make every write fail for as long as the string exists.
const wellFormed = (s: string) => s.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
const clip = (s: string) => {
  const cps = Array.from(wellFormed(s));
  return cps.length > DESC_MAX ? cps.slice(0, DESC_MAX).join('') : cps.join('');
};
const enabledFirst = <T extends { enabled: boolean }>(xs: T[], max: number) =>
  xs.length <= max ? xs : [...xs.filter((x) => x.enabled), ...xs.filter((x) => !x.enabled)].slice(0, max);

/** Names, types and flags only: no URLs, commands, args, env or headers ever reach the device row. */
export function toAgentCatalog(view: CatalogView, lang: Language): AgentCatalog {
  const out: AgentCatalog = {
    v: 1,
    commands: [{ name: 'mcp', description: rt(lang, 'cmdMcp') }],
    // The schema has no "missing" flag, so a skill whose folder is gone must not look selectable.
    skills: enabledFirst(
      view.skills
        .filter((s) => !s.missing)
        .map((s) => ({ name: wellFormed(s.name), description: clip(s.description), enabled: s.enabled })),
      MAX_SKILLS,
    ),
    mcp: enabledFirst(
      view.mcp.map((m) => ({ name: wellFormed(m.name), type: m.type, enabled: m.enabled })),
      MAX_MCP,
    ),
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
  /** First wait before a failed publish is tried again; doubles per failure up to `retryMaxMs`. */
  retryMs?: number;
  retryMaxMs?: number;
}): () => void {
  const debounceMs = o.debounceMs ?? 1000;
  const retryStart = o.retryMs ?? 30_000;
  const retryMax = o.retryMaxMs ?? 10 * 60_000;
  let retryDelay = retryStart;
  let retryTimer: NodeJS.Timeout | undefined;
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
        let failed = false;
        try {
          const next = toAgentCatalog(await o.catalog.list(), await o.lang());
          if (stopped || isDeepStrictEqual(next, last)) continue;
          const { data, error } = await o.sb
            .from('devices')
            .update({ agent_catalog: next as unknown as Json })
            .eq('id', o.deviceId)
            .select('id');
          if (error) throw new Error(error.message);
          // An update that matches no row reports no error, so without this the catalog would look published.
          if (!data || data.length === 0) throw new Error('device row not found');
          last = next;
          retryDelay = retryStart;
        } catch (e) {
          failed = true;
          if (!stopped) o.log.debug('agent catalog publish failed', { error: errMessage(e) });
        }
        // Without this a failure (offline, device row not registered yet) would last until the next catalog change.
        if (failed && !stopped) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => void publish(), retryDelay);
          retryDelay = Math.min(retryDelay * 2, retryMax);
        }
      } while (again && !stopped);
    } finally {
      running = false;
    }
  }

  const unsubscribe = o.catalog.onChange(() => {
    if (stopped) return;
    clearTimeout(timer);
    clearTimeout(retryTimer);
    retryDelay = retryStart;
    timer = setTimeout(() => void publish(), debounceMs);
  });
  void publish();

  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(retryTimer);
    unsubscribe();
  };
}
