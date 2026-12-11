// Apple Push Notification service, token-based (https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns).
// One HTTP/2 request per device. The provider token is a JWT signed with the team's .p8 key.

import { signJwt } from './jwt.ts';
import { nativeToken, type PushMessage, type PushResult } from './push.ts';

export interface ApnsConfig {
  /** contents of the AuthKey_XXXXXXXXXX.p8 file */
  keyP8: string;
  keyId: string;
  teamId: string;
  /** the app's bundle identifier */
  topic: string;
}

export const APNS_PRODUCTION = 'https://api.push.apple.com';
export const APNS_SANDBOX = 'https://api.sandbox.push.apple.com';

/** How long a reminder may wait for a phone that is off or out of reach before Apple drops it. */
const EXPIRES_AFTER_SECONDS = 60 * 60;
/** Apple accepts a provider token for up to an hour and rejects one refreshed too often: reuse it for half of that. */
const PROVIDER_TOKEN_TTL_MS = 30 * 60_000;
const CONCURRENCY = 20;

/** null when any of the three secrets is missing: iPhones are then skipped, nothing else is affected. */
export function apnsConfigFromEnv(get: (name: string) => string | undefined): ApnsConfig | null {
  const keyP8 = get('APNS_KEY_P8');
  const keyId = get('APNS_KEY_ID');
  const teamId = get('APNS_TEAM_ID');
  if (!keyP8 || !keyId || !teamId) return null;
  return { keyP8, keyId, teamId, topic: get('APNS_TOPIC') ?? 'app.tarry.mobile' };
}

let cachedToken: { for: string; jwt: string; at: number } | null = null;

async function providerToken(cfg: ApnsConfig, now: number): Promise<string> {
  const cacheKey = `${cfg.teamId}:${cfg.keyId}`;
  if (cachedToken && cachedToken.for === cacheKey && now - cachedToken.at < PROVIDER_TOKEN_TTL_MS) return cachedToken.jwt;
  const jwt = await signJwt('ES256', cfg.keyP8, { kid: cfg.keyId }, { iss: cfg.teamId, iat: Math.floor(now / 1000) });
  cachedToken = { for: cacheKey, jwt, at: now };
  return jwt;
}

export interface ApnsOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

async function sendOne(m: PushMessage, cfg: ApnsConfig, jwt: string, opts: Required<ApnsOptions>): Promise<PushResult> {
  const deviceToken = nativeToken(m.to);
  if (!/^[0-9a-fA-F]{32,256}$/.test(deviceToken)) {
    return { ok: false, deviceNotRegistered: true, transient: false, error: 'malformed APNs device token' };
  }
  const payload = JSON.stringify({
    aps: { alert: { title: m.title, body: m.body }, sound: 'default' },
    // expo-notifications reads a remote notification's `data` from this key
    body: m.data ?? {},
  });
  // A token is tied to the environment the app was signed for (App Store / TestFlight = production, a build run
  // from Xcode = sandbox) and nothing in the token says which. Production answers BadDeviceToken for a sandbox
  // token, so that one answer means "ask the other host", and a token both reject is dead.
  for (const host of [APNS_PRODUCTION, APNS_SANDBOX]) {
    let res: Response;
    try {
      res = await opts.fetchImpl(`${host}/3/device/${deviceToken}`, {
        method: 'POST',
        headers: {
          authorization: `bearer ${jwt}`,
          'apns-topic': cfg.topic,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(Math.floor(opts.now() / 1000) + EXPIRES_AFTER_SECONDS),
          ...(m.collapseId ? { 'apns-collapse-id': m.collapseId } : {}),
          'content-type': 'application/json',
        },
        body: payload,
      });
    } catch (e) {
      return { ok: false, deviceNotRegistered: false, transient: true, error: String(e) };
    }
    if (res.ok) {
      await res.body?.cancel();
      return { ok: true, deviceNotRegistered: false, transient: false };
    }
    const reason = await res.json().then((j) => String((j as { reason?: unknown }).reason ?? ''), () => '');
    if (res.status === 400 && reason === 'BadDeviceToken') continue;
    if (res.status === 403) cachedToken = null; // a rejected provider token must not be reused
    return {
      ok: false,
      deviceNotRegistered: res.status === 410 || reason === 'DeviceTokenNotForTopic',
      transient: res.status === 429 || res.status >= 500,
      error: `APNs ${res.status} ${reason}`.trim(),
    };
  }
  return { ok: false, deviceNotRegistered: true, transient: false, error: 'APNs 400 BadDeviceToken' };
}

export async function sendApns(messages: PushMessage[], cfg: ApnsConfig, options: ApnsOptions = {}): Promise<PushResult[]> {
  const opts = { fetchImpl: options.fetchImpl ?? fetch, now: options.now ?? Date.now };
  let jwt: string;
  try {
    jwt = await providerToken(cfg, opts.now());
  } catch (e) {
    // a key that cannot sign is a configuration error: retrying the same key cannot help
    return messages.map(() => ({ ok: false, deviceNotRegistered: false, transient: false, error: `APNs key: ${String(e)}` }));
  }
  const results: PushResult[] = [];
  for (let i = 0; i < messages.length; i += CONCURRENCY) {
    results.push(...await Promise.all(messages.slice(i, i + CONCURRENCY).map((m) => sendOne(m, cfg, jwt, opts))));
  }
  return results;
}
