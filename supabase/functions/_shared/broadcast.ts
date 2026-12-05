// Server-side broadcast on the user's private Realtime channel `user:{uid}` (docs/ARCHITECTURE.md).

import { requireEnv, supabaseUrl } from './env.ts';

export type Broadcaster = (userId: string, event: string, payload: Record<string, unknown>) => Promise<boolean>;

/** Realtime REST batch endpoint; best effort (returns false instead of throwing). */
export function makeBroadcaster(fetchImpl: typeof fetch = fetch): Broadcaster {
  return async (userId, event, payload) => {
    try {
      const key = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
      const res = await fetchImpl(`${supabaseUrl()}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
        body: JSON.stringify({ messages: [{ topic: `user:${userId}`, event, payload, private: true }] }),
      });
      await res.body?.cancel();
      if (!res.ok) console.warn(`broadcast ${event} failed: HTTP ${res.status}`);
      return res.ok;
    } catch (e) {
      console.warn(`broadcast ${event} failed`, e);
      return false;
    }
  };
}
