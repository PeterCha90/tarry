import type { AguiEnvelope } from '@tarry/shared';
import type { Sb } from '../supabase.js';
import type { BlobStore } from './hub.js';

/** Stores oversized AG-UI events in `agui_event_blobs` (owner-only RLS) and returns the ref clients resolve. */
export function createBlobStore(sb: Sb, userId: string): BlobStore {
  return async (env: AguiEnvelope) => {
    const { data, error } = await sb
      .from('agui_event_blobs')
      .insert({ user_id: userId, run_id: env.runId, seq: env.seq, event: env.event as never })
      .select('id')
      .single();
    if (error) throw new Error(`agui_event_blobs: ${error.message}`);
    return { table: 'agui_event_blobs', id: data.id };
  };
}
