import { execFileSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createTarryClient, type TarryClient } from '../../src/index.js';
import { memoryKeyStore } from '../helpers/fake-supabase.js';

export interface LocalEnv {
  url: string;
  anonKey: string;
  serviceKey: string;
  mailUrl: string;
}

/** Reads the local Supabase stack config; returns null (=> suites skip) when it is not reachable. */
export async function loadLocalEnv(): Promise<LocalEnv | null> {
  try {
    let vars: Record<string, string> = {};
    if (process.env.TARRY_SUPABASE_URL && process.env.TARRY_SUPABASE_ANON_KEY && process.env.TARRY_SUPABASE_SERVICE_KEY) {
      vars = {
        API_URL: process.env.TARRY_SUPABASE_URL,
        ANON_KEY: process.env.TARRY_SUPABASE_ANON_KEY,
        SERVICE_ROLE_KEY: process.env.TARRY_SUPABASE_SERVICE_KEY,
      };
    } else {
      const out = execFileSync('supabase', ['status', '-o', 'env'], {
        cwd: process.env.TARRY_MAIN_REPO ?? '/Users/peter/orca/projects/tarry',
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 20_000,
      });
      for (const line of out.split('\n')) {
        const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
        if (m) vars[m[1] as string] = m[2] as string;
      }
    }
    const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = vars;
    if (!API_URL || !ANON_KEY || !SERVICE_ROLE_KEY) return null;
    const health = await fetch(`${API_URL}/auth/v1/health`, { headers: { apikey: ANON_KEY }, signal: AbortSignal.timeout(3000) });
    if (!health.ok) return null;
    return { url: API_URL, anonKey: ANON_KEY, serviceKey: SERVICE_ROLE_KEY, mailUrl: process.env.TARRY_MAIL_URL ?? 'http://127.0.0.1:54324' };
  } catch {
    return null;
  }
}

export function adminClient(env: LocalEnv): SupabaseClient {
  return createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

export function newClient(env: LocalEnv): TarryClient & { keys: ReturnType<typeof memoryKeyStore> } {
  const keys = memoryKeyStore(null);
  const client = createTarryClient({
    supabaseUrl: env.url,
    anonKey: env.anonKey,
    storage: memoryStorage(),
    keyStore: keys,
    relayUrl: '',
    language: 'ko',
  });
  return Object.assign(client, { keys });
}

export const uniqueEmail = (tag: string) => `it-${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`;

export async function waitUntil<T>(fn: () => T | Promise<T>, ms = 8000, step = 100): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error('waitUntil timed out');
    await new Promise((r) => setTimeout(r, step));
  }
}
