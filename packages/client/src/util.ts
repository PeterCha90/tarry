import { unwrap } from './errors.js';

/** The server cuts a list here (`max_rows` in supabase/config.toml). */
const PAGE_ROWS = 1000;

/**
 * Every row of a query, page by page. `page` must order the rows the same way each time. Rejects when any page fails:
 * nobody may act on part of a list.
 */
export async function allRows<T extends { id: string }>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  // by id: a row added while reading pushes one onto the next page a second time
  const rows = new Map<string, T>();
  for (let from = 0; ; from += PAGE_ROWS) {
    const res = await page(from, from + PAGE_ROWS - 1);
    const got = unwrap(res as Parameters<typeof unwrap>[0]) as T[];
    for (const row of got) rows.set(row.id, row);
    if (got.length < PAGE_ROWS) return [...rows.values()];
  }
}

/** RFC 4122 v4 uuid. Uses crypto.randomUUID when present, else getRandomValues (RN needs the polyfill). */
export function uuidv4(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } })
    .crypto;
  if (c?.randomUUID) return c.randomUUID();
  if (!c?.getRandomValues) throw new Error('crypto.getRandomValues is not available (import react-native-get-random-values first)');
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Escape a value for use inside a PostgREST `ilike` pattern (% and _ are wildcards). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Quote a value for a PostgREST `or(...)` filter string. */
export function quoteFilterValue(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
