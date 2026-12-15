import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Language } from '@tarry/shared';

export const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'] as const;
export const CALLBACK_PATH = '/oauth/gmail';
export const CONNECT_TIMEOUT_MS = 5 * 60_000;

export type FetchFn = typeof fetch;

export interface TokenResponse {
  accessToken: string;
  expiresInSec: number;
  refreshToken?: string;
  scope: string;
}

/** Google said the refresh token is no longer valid (revoked, expired in test mode, password change). */
export class InvalidGrantError extends Error {
  constructor() {
    super('invalid_grant');
    this.name = 'InvalidGrantError';
  }
}

export interface OAuthClient {
  clientId: string;
  clientSecret?: string;
}

export function makePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function buildAuthUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string }): string {
  const u = new URL(AUTH_ENDPOINT);
  u.searchParams.set('client_id', o.clientId);
  u.searchParams.set('redirect_uri', o.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', GMAIL_SCOPES.join(' '));
  u.searchParams.set('state', o.state);
  u.searchParams.set('code_challenge', o.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  return u.toString();
}

async function postForm(f: FetchFn, url: string, form: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await f(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function toTokens(json: Record<string, unknown>): TokenResponse {
  if (typeof json.access_token !== 'string') throw new Error('Google did not return an access token');
  return {
    accessToken: json.access_token,
    expiresInSec: typeof json.expires_in === 'number' ? json.expires_in : 3600,
    ...(typeof json.refresh_token === 'string' ? { refreshToken: json.refresh_token } : {}),
    scope: typeof json.scope === 'string' ? json.scope : '',
  };
}

const withSecret = (c: OAuthClient): Record<string, string> => (c.clientSecret ? { client_secret: c.clientSecret } : {});
/** Error text for the user: Google's error code only, never request values. */
const errCode = (j: Record<string, unknown>) => (typeof j.error === 'string' ? j.error : 'unknown_error');

export async function exchangeCode(f: FetchFn, c: OAuthClient, o: { code: string; verifier: string; redirectUri: string }): Promise<TokenResponse> {
  const r = await postForm(f, TOKEN_ENDPOINT, {
    grant_type: 'authorization_code',
    code: o.code,
    code_verifier: o.verifier,
    redirect_uri: o.redirectUri,
    client_id: c.clientId,
    ...withSecret(c),
  });
  if (r.status !== 200) throw new Error(`Google sign-in failed (${errCode(r.json)})`);
  return toTokens(r.json);
}

export async function refreshAccessToken(f: FetchFn, c: OAuthClient, refreshToken: string): Promise<TokenResponse> {
  const r = await postForm(f, TOKEN_ENDPOINT, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: c.clientId,
    ...withSecret(c),
  });
  if (r.status !== 200) {
    if (errCode(r.json) === 'invalid_grant') throw new InvalidGrantError();
    throw new Error(`Google token refresh failed (${errCode(r.json)})`);
  }
  return toTokens(r.json);
}

/** Best effort: a failed revoke must not stop the user from disconnecting. */
export async function revokeToken(f: FetchFn, token: string): Promise<boolean> {
  try {
    const r = await postForm(f, REVOKE_ENDPOINT, { token });
    return r.status === 200;
  } catch {
    return false;
  }
}

export interface Loopback {
  port: number;
  redirectUri: string;
  close(): void;
}

export interface LoopbackOptions {
  state: string;
  lang: Language;
  timeoutMs?: number;
  /** Called with the authorization code; resolves true when the connection was stored. */
  onCode(code: string): Promise<boolean>;
  /** The user said no, or Google reported an error. */
  onFail(reason: string): void;
  onTimeout(): void;
}

const PAGE: Record<'ok' | 'fail', Record<Language, { title: string; text: string }>> = {
  ok: {
    ko: { title: '연결됐어요', text: '연결됐어요, 이 창은 닫아도 돼요' },
    en: { title: 'Connected', text: 'Connected. You can close this window.' },
  },
  fail: {
    ko: { title: '연결하지 못했어요', text: '연결하지 못했어요. Tarry로 돌아가서 다시 시도해 주세요.' },
    en: { title: 'Could not connect', text: 'Could not connect. Go back to Tarry and try again.' },
  },
};

export function resultPage(kind: 'ok' | 'fail', lang: Language): string {
  const p = PAGE[kind][lang] ?? PAGE[kind].ko;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${p.title}</title><style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#222;background:#faf8f5}p{font-size:18px;padding:0 24px;text-align:center}</style></head><body><p>${p.text}</p></body></html>`;
}

/** One-shot listener on 127.0.0.1 (random port). Wrong `state` is answered with a failure page and ignored. */
export async function startLoopback(o: LoopbackOptions): Promise<Loopback> {
  let done = false;
  let timer: NodeJS.Timeout | undefined;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const page = (status: number, kind: 'ok' | 'fail') => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(resultPage(kind, o.lang));
    };
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
      res.writeHead(404).end();
      return;
    }
    if (done || url.searchParams.get('state') !== o.state) return page(400, 'fail');
    done = true;
    const finish = (kind: 'ok' | 'fail') => {
      page(kind === 'ok' ? 200 : 400, kind);
      close();
    };
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    if (error || !code) {
      o.onFail(error ?? 'no_code');
      return finish('fail');
    }
    o.onCode(code).then(
      (ok) => finish(ok ? 'ok' : 'fail'),
      () => finish('fail'),
    );
  });
  function close(): void {
    done = true;
    if (timer) clearTimeout(timer);
    server.close();
    // let the page being sent finish, then drop idle keep-alive sockets
    setTimeout(() => server.closeAllConnections(), 200).unref();
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  timer = setTimeout(() => {
    if (done) return;
    close();
    o.onTimeout();
  }, o.timeoutMs ?? CONNECT_TIMEOUT_MS);
  timer.unref();
  return { port, redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`, close };
}
