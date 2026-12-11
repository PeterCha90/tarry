// Firebase Cloud Messaging, HTTP v1 (https://firebase.google.com/docs/cloud-messaging/send/v1-api).
// A service account signs a short JWT, Google trades it for an access token, and each device gets one request.

import { signJwt } from './jwt.ts';
import { nativeToken, type PushMessage, type PushResult, REMINDER_CHANNEL_ID } from './push.ts';

export interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const CONCURRENCY = 20;

/**
 * The service account key file (JSON), as the secret `FCM_SERVICE_ACCOUNT`. null when it is missing or not a
 * service account: Android phones are then skipped, nothing else is affected.
 */
export function fcmAccountFromEnv(raw: string | undefined): FcmServiceAccount | null {
  if (!raw) return null;
  try {
    const a = JSON.parse(raw) as Partial<FcmServiceAccount>;
    if (typeof a.project_id === 'string' && typeof a.client_email === 'string' && typeof a.private_key === 'string') {
      return { project_id: a.project_id, client_email: a.client_email, private_key: a.private_key };
    }
  } catch { /* falls through */ }
  console.warn('FCM_SERVICE_ACCOUNT is set but is not a service account key file');
  return null;
}

export interface FcmOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

let cachedAccess: { for: string; token: string; expiresAt: number } | null = null;

type Access = { token: string } | { error: string; transient: boolean };

async function accessToken(account: FcmServiceAccount, opts: Required<FcmOptions>): Promise<Access> {
  const now = opts.now();
  if (cachedAccess && cachedAccess.for === account.client_email && cachedAccess.expiresAt - now > 60_000) {
    return { token: cachedAccess.token };
  }
  const iat = Math.floor(now / 1000);
  let assertion: string;
  try {
    assertion = await signJwt('RS256', account.private_key, { typ: 'JWT' }, {
      iss: account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat,
      exp: iat + 3600,
    });
  } catch (e) {
    return { error: `FCM key: ${String(e)}`, transient: false };
  }
  try {
    const res = await opts.fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { error: `FCM auth HTTP ${res.status}`, transient: res.status === 429 || res.status >= 500 };
    }
    const j = await res.json() as { access_token?: string; expires_in?: number };
    if (!j.access_token) return { error: 'FCM auth returned no token', transient: true };
    cachedAccess = { for: account.client_email, token: j.access_token, expiresAt: now + (j.expires_in ?? 3600) * 1000 };
    return { token: j.access_token };
  } catch (e) {
    return { error: String(e), transient: true };
  }
}

interface FcmError {
  error?: { status?: string; message?: string; details?: { errorCode?: string }[] };
}

async function sendOne(m: PushMessage, account: FcmServiceAccount, token: string, opts: Required<FcmOptions>): Promise<PushResult> {
  // Data-only on purpose: expo-notifications builds the notification itself from these keys (and puts the JSON in
  // `body` into the notification's `data`), so a tap routes the same way whether the app was open or not.
  const message = {
    token: nativeToken(m.to),
    android: { priority: 'HIGH', ttl: '3600s', ...(m.collapseId ? { collapse_key: m.collapseId } : {}) },
    data: { title: m.title, message: m.body, body: JSON.stringify(m.data ?? {}), channelId: REMINDER_CHANNEL_ID },
  };
  try {
    const res = await opts.fetchImpl(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    if (res.ok) {
      await res.body?.cancel();
      return { ok: true, deviceNotRegistered: false, transient: false };
    }
    const err = (await res.json().catch(() => ({})) as FcmError).error ?? {};
    const code = err.details?.find((d) => d.errorCode)?.errorCode ?? err.status ?? '';
    if (res.status === 401 || res.status === 403) cachedAccess = null;
    return {
      ok: false,
      deviceNotRegistered: res.status === 404 || code === 'UNREGISTERED' ||
        (res.status === 400 && /registration token/i.test(err.message ?? '')),
      transient: res.status === 429 || res.status >= 500,
      error: `FCM ${res.status} ${code}`.trim(),
    };
  } catch (e) {
    return { ok: false, deviceNotRegistered: false, transient: true, error: String(e) };
  }
}

export async function sendFcm(messages: PushMessage[], account: FcmServiceAccount, options: FcmOptions = {}): Promise<PushResult[]> {
  const opts = { fetchImpl: options.fetchImpl ?? fetch, now: options.now ?? Date.now };
  const access = await accessToken(account, opts);
  if ('error' in access) {
    return messages.map(() => ({ ok: false, deviceNotRegistered: false, transient: access.transient, error: access.error }));
  }
  const results: PushResult[] = [];
  for (let i = 0; i < messages.length; i += CONCURRENCY) {
    results.push(...await Promise.all(messages.slice(i, i + CONCURRENCY).map((m) => sendOne(m, account, access.token, opts))));
  }
  return results;
}
