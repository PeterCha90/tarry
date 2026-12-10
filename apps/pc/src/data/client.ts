import type { TarryClient } from './ports';
import { createMockClient, type MockOptions } from './mock/client';

export interface CreateTarryClientOptions {
  /** Phase 1 only knows `mock`. Phase 2: `live` with `{ supabaseUrl, anonKey, ... }` from @tarry/client. */
  mode?: 'mock' | 'live';
  mock?: MockOptions;
}

/**
 * Single construction point for the data layer. Phase 2 replaces the body with
 * `createTarryClient` from `@tarry/client` (same name, same port shapes).
 */
export function createTarryClient(opts: CreateTarryClientOptions = {}): TarryClient {
  if (opts.mode === 'live') {
    throw new Error('live client is wired in phase 2 (@tarry/client)');
  }
  return createMockClient(opts.mock);
}

/** `?mock=signedIn,core=online` style overrides for dev + screenshots. */
export function mockOptionsFromSearch(search: string): MockOptions {
  const q = new URLSearchParams(search);
  const core = q.get('core');
  return {
    signedIn: q.get('signedIn') === '1',
    core: core === 'online' || core === 'offline' || core === 'elsewhere' || core === 'unlinked' ? core : 'none',
    googleConnected: q.get('google') === '1',
    canListCalendars: q.get('listcal') !== '0',
    demo: q.get('demo') !== '0',
    streamDelayMs: q.has('stream') ? Number(q.get('stream')) : undefined,
  };
}
