import { describe, expect, it } from 'vitest';
import { createTarryClient } from '../../src/index.js';
import { memoryKeyStore } from '../helpers/fake-supabase.js';

/** Records every key the auth client asks the session storage for. */
function recordingStorage() {
  const keys: unknown[] = [];
  const data = new Map<string, string>();
  return {
    keys,
    storage: {
      getItem: async (key: string) => (keys.push(key), data.get(key) ?? null),
      setItem: async (key: string, value: string) => void (keys.push(key), data.set(key, value)),
      removeItem: async (key: string) => void (keys.push(key), data.delete(key)),
    },
  };
}

const offlineFetch = (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch;

describe('auth session storage key', () => {
  it('is a string when the app passes no storageKey (Expo SecureStore rejects anything else)', async () => {
    const { keys, storage } = recordingStorage();
    const client = createTarryClient({ supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon', storage, keyStore: memoryKeyStore(), relayUrl: '', fetch: offlineFetch });
    await client.supabase.auth.getSession();
    await client.dispose();
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => typeof k === 'string' && k.length > 0)).toBe(true);
  });

  it('uses the storageKey the app passes', async () => {
    const { keys, storage } = recordingStorage();
    const client = createTarryClient({ supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon', storage, keyStore: memoryKeyStore(), relayUrl: '', fetch: offlineFetch, storageKey: 'tarry.test.auth' });
    await client.supabase.auth.getSession();
    await client.dispose();
    expect(keys.some((k) => k === 'tarry.test.auth')).toBe(true);
  });
});
