import { createClient, type AdminClient } from './deps.ts';
import { decodeJwtPayload, timingSafeEqualStr } from './crypto.ts';
import { env, requireEnv, supabaseUrl } from './env.ts';
import { HttpError } from './http.ts';

export interface AuthedUser {
  id: string;
  email: string | null;
  /** auth session id of this JWT (claim `session_id`), if present */
  sessionId: string | null;
  /** the raw access token, for calls made on behalf of the user */
  jwt: string;
}

export type Authenticate = (req: Request) => Promise<AuthedUser>;

export function bearerToken(req: Request): string | null {
  const h = req.headers.get('Authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : null;
}

export function adminClient(): AdminClient {
  return createClient(supabaseUrl(), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Client acting as the user (RLS applies). */
export function userClient(jwt: string): AdminClient {
  return createClient(supabaseUrl(), env('SUPABASE_ANON_KEY') ?? requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Stateless client for credential checks (never persists the session it creates). */
export function ephemeralAnonClient(): AdminClient {
  return createClient(supabaseUrl(), requireEnv('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Validates the caller's JWT with the auth server (works with or without gateway JWT verification). */
export function makeAuthenticate(admin: AdminClient): Authenticate {
  return async (req) => {
    const jwt = bearerToken(req);
    if (!jwt) throw new HttpError(401, 'unauthorized', 'missing bearer token');
    const { data, error } = await admin.auth.getUser(jwt);
    if (error || !data.user) throw new HttpError(401, 'unauthorized', 'invalid or expired token');
    const sid = decodeJwtPayload(jwt).session_id;
    return {
      id: data.user.id,
      email: data.user.email ?? null,
      sessionId: typeof sid === 'string' ? sid : null,
      jwt,
    };
  };
}

/**
 * Server-to-server calls (pg_cron / pg_net, DB webhooks) carry either the service role key or the
 * Tarry-owned INTERNAL_FUNCTION_TOKEN as bearer. The token exists because the edge runtime's
 * SUPABASE_SERVICE_ROLE_KEY stopped matching the legacy key stored in Vault (new API keys), which
 * turned every SQL -> function call into a 401 (migration 20261207000001).
 */
export function isServiceCall(req: Request, serviceKey: string, internalToken: string | undefined = env('INTERNAL_FUNCTION_TOKEN')): boolean {
  const t = bearerToken(req);
  if (!t) return false;
  if (serviceKey && timingSafeEqualStr(t, serviceKey)) return true;
  return Boolean(internalToken) && timingSafeEqualStr(t, internalToken as string);
}

export function requireServiceRole(req: Request, serviceKey: string, internalToken?: string): void {
  if (!isServiceCall(req, serviceKey, internalToken ?? env('INTERNAL_FUNCTION_TOKEN'))) {
    throw new HttpError(401, 'unauthorized', 'service role required');
  }
}
