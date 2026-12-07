import type { Authenticate } from '../_shared/auth.ts';
import { pkceChallenge, randomToken } from '../_shared/crypto.ts';
import { HttpError, json, readJson, redirect, requireMethod, str, subpath, withErrors } from '../_shared/http.ts';
import { buildAuthUrl, emailFromIdToken, type TokenResponse } from '../_shared/google.ts';
import { GoogleApiError } from '../_shared/google.ts';

export const FN = 'google-oauth';
export const STATE_TTL_MS = 10 * 60_000;

export interface OAuthState {
  state: string;
  user_id: string;
  code_verifier: string;
  redirect_uri: string;
  expires_at: string;
}

export interface GoogleOAuthDeps {
  authenticate: Authenticate;
  clientId: () => string;
  /** the registered redirect URI of THIS function (…/google-oauth/callback) */
  callbackUrl: () => string;
  /** extra allowed client redirect prefixes (e.g. exp://192.168.0.2:8081 during Expo dev) */
  extraRedirectPrefixes?: () => string[];
  saveState: (s: OAuthState) => Promise<void>;
  /** deletes and returns the state: single use */
  consumeState: (state: string) => Promise<OAuthState | null>;
  exchangeCode: (p: { code: string; verifier: string; redirectUri: string }) => Promise<TokenResponse>;
  /** encrypts + upserts google_accounts (fresh grant: clears sync token, channel and error) */
  saveAccount: (userId: string, p: { refreshToken: string; email: string | null; grantedScopes: string | null }) => Promise<void>;
  /** calendar discovery + initial sync + push channels; failures must not break the connect flow */
  afterConnect: (userId: string) => Promise<void>;
  disconnect: (userId: string) => Promise<void>;
  now?: () => number;
}

/** Client redirects we are willing to send the browser to: the apps' custom scheme and loopback ports (PC app). */
export function isAllowedRedirect(uri: string, extraPrefixes: string[] = []): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'tarry:') return true;
  if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]')) return true;
  return extraPrefixes.some((p) => p.length > 0 && uri.startsWith(p));
}

function withResult(base: string, params: Record<string, string>): string {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Routes (function `google-oauth`):
 *   POST start       user JWT  { redirect_uri }  -> { url }   open `url` in the system browser (PKCE, offline access)
 *   GET  callback    Google redirect (no JWT)    -> 302 to redirect_uri?status=success|error[&reason=…]
 *   POST disconnect  user JWT                    -> { disconnected: true }
 * `redirect_uri` is where the browser lands afterwards: `tarry://...` (mobile / deep link) or the PC app's loopback
 * `http://127.0.0.1:<port>/...`.
 */
export function createHandler(deps: GoogleOAuthDeps) {
  return withErrors(async (req) => {
    const route = subpath(req, FN);
    if (route === 'callback') return await callback(deps, req);
    requireMethod(req, 'POST');
    if (route === 'start') return await start(deps, req);
    if (route === 'disconnect') {
      const user = await deps.authenticate(req);
      await deps.disconnect(user.id);
      return json({ disconnected: true });
    }
    throw new HttpError(404, 'not_found', `unknown route "${route}"`);
  });
}

async function start(deps: GoogleOAuthDeps, req: Request): Promise<Response> {
  const user = await deps.authenticate(req);
  const body = await readJson(req);
  const redirectUri = str(body.redirect_uri);
  if (!redirectUri || !isAllowedRedirect(redirectUri, deps.extraRedirectPrefixes?.() ?? [])) {
    throw new HttpError(400, 'invalid_redirect_uri', 'redirect_uri must be a tarry:// link or a loopback http URL');
  }
  const now = deps.now?.() ?? Date.now();
  const state = randomToken(32);
  const verifier = randomToken(48);   // 64 chars, within RFC 7636's 43..128
  await deps.saveState({
    state,
    user_id: user.id,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    expires_at: new Date(now + STATE_TTL_MS).toISOString(),
  });
  const url = buildAuthUrl({
    clientId: deps.clientId(),
    redirectUri: deps.callbackUrl(),
    state,
    challenge: await pkceChallenge(verifier),
    loginHint: user.email ?? undefined,
  });
  return json({ url, expires_in: STATE_TTL_MS / 1000 });
}

async function callback(deps: GoogleOAuthDeps, req: Request): Promise<Response> {
  requireMethod(req, 'GET');
  const q = new URL(req.url).searchParams;
  const state = q.get('state');
  if (!state) throw new HttpError(400, 'invalid_state', 'missing state');

  const saved = await deps.consumeState(state);
  const now = deps.now?.() ?? Date.now();
  if (!saved || Date.parse(saved.expires_at) < now) {
    // no trustworthy redirect target: plain error page
    throw new HttpError(400, 'invalid_state', '연결 요청이 만료됐어요. 앱에서 다시 시도해주세요');
  }
  const fail = (reason: string) => redirect(withResult(saved.redirect_uri, { status: 'error', reason }));

  const googleError = q.get('error');
  if (googleError) return fail(googleError === 'access_denied' ? 'access_denied' : 'google_error');
  const code = q.get('code');
  if (!code) return fail('missing_code');

  let tokens: TokenResponse;
  try {
    tokens = await deps.exchangeCode({ code, verifier: saved.code_verifier, redirectUri: deps.callbackUrl() });
  } catch (e) {
    console.error('google code exchange failed', e instanceof GoogleApiError ? `${e.status} ${e.reason}` : e);
    return fail('exchange_failed');
  }
  if (!tokens.refresh_token) return fail('no_refresh_token');
  if (!(tokens.scope ?? '').includes('calendar')) return fail('calendar_scope_missing');

  const email = emailFromIdToken(tokens.id_token);
  await deps.saveAccount(saved.user_id, { refreshToken: tokens.refresh_token, email, grantedScopes: tokens.scope ?? null });
  await deps.afterConnect(saved.user_id).catch((e) => console.error('initial calendar sync failed', e));
  return redirect(withResult(saved.redirect_uri, { status: 'success', ...(email ? { email } : {}) }));
}
