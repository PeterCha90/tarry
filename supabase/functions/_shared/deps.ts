// Single place that pins third-party imports for every edge function.
import { createClient as create, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';

// The functions use untyped table access (schema lives in SQL migrations), so the client is typed loosely.
// deno-lint-ignore no-explicit-any
export type AdminClient = SupabaseClient<any, 'public', any>;

export function createClient(...args: Parameters<typeof create>): AdminClient {
  return create(...args) as unknown as AdminClient;
}
