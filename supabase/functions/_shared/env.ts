import { HttpError } from './http.ts';

export function env(name: string): string | undefined {
  const v = Deno.env.get(name);
  return v && v.length > 0 ? v : undefined;
}

/** Required configuration: a missing value is a deployment error (500), never a client error. */
export function requireEnv(name: string): string {
  const v = env(name);
  if (!v) throw new HttpError(500, 'misconfigured', `missing env ${name}`);
  return v;
}

export function supabaseUrl(): string {
  return requireEnv('SUPABASE_URL').replace(/\/$/, '');
}

/**
 * Public base URL of the functions (what Google / browsers reach), e.g. https://<ref>.supabase.co/functions/v1.
 * Inside the local edge runtime SUPABASE_URL is an internal address, so allow an explicit override.
 */
export function functionsPublicUrl(): string {
  return (env('FUNCTIONS_PUBLIC_URL') ?? `${supabaseUrl()}/functions/v1`).replace(/\/$/, '');
}
