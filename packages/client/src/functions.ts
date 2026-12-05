import { fromFunctionError } from './errors.js';
import type { TarryDb } from './types.js';

/**
 * Invokes a Supabase edge function as the signed-in user and returns the JSON body.
 * Errors carry the function's stable `error` code (docs: supabase/functions/_shared/http.ts) as `TarryError.code`.
 */
export async function invokeFn<T = unknown>(supabase: TarryDb, name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw await fromFunctionError(error);
  return data as T;
}
