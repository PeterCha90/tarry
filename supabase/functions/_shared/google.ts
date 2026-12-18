// Google OAuth 2.0 (authorization code + PKCE, offline access) and Calendar API v3 over plain fetch.
// Docs: https://developers.google.com/identity/protocols/oauth2/web-server
//       https://developers.google.com/calendar/api/guides/push

import { decodeJwtPayload } from './crypto.ts';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  // lists the account's calendars (shared / work calendars)
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

/** Google answered with an error. `reason` is Google's machine reason / OAuth error code when present. */
export class GoogleApiError extends Error {
  constructor(public readonly status: number, public readonly reason: string, message?: string) {
    super(message ?? `Google API ${status} ${reason}`);
    this.name = 'GoogleApiError';
  }
  get isInvalidGrant(): boolean {
    return this.reason === 'invalid_grant';
  }
}

export function buildAuthUrl(p: { clientId: string; redirectUri: string; state: string; challenge: string; loginHint?: string }): string {
  const q = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    state: p.state,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',        // refresh token
    prompt: 'consent',             // Google only returns a refresh token on consent
    include_granted_scopes: 'true',
  });
  if (p.loginHint) q.set('login_hint', p.loginHint);
  return `${GOOGLE_AUTH_URL}?${q}`;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
}

async function tokenRequest(params: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenResponse> {
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const body = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    throw new GoogleApiError(res.status, String(body.error ?? 'token_error'), String(body.error_description ?? body.error ?? res.status));
  }
  return body as unknown as TokenResponse;
}

export function exchangeCode(
  cfg: GoogleOAuthConfig,
  p: { code: string; verifier: string; redirectUri: string },
  fetchImpl: typeof fetch = fetch,
): Promise<TokenResponse> {
  return tokenRequest({
    grant_type: 'authorization_code',
    code: p.code,
    code_verifier: p.verifier,
    redirect_uri: p.redirectUri,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
  }, fetchImpl);
}

export function refreshAccessToken(cfg: GoogleOAuthConfig, refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<TokenResponse> {
  return tokenRequest({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
  }, fetchImpl);
}

export async function revokeToken(token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(GOOGLE_REVOKE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
  });
  await res.body?.cancel();
}

export function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const email = decodeJwtPayload(idToken).email;
  return typeof email === 'string' ? email : null;
}

// ---------------------------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------------------------

export interface GoogleEventTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GoogleEvent {
  id: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
  updated?: string;
  extendedProperties?: { private?: Record<string, string> };
}

export interface EventsPage {
  items: GoogleEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

export interface CalendarPort {
  listEvents(p: { syncToken?: string; pageToken?: string; timeMin?: string; timeMax?: string }): Promise<EventsPage>;
  /** events created by Tarry carry a private extended property tarry_event_id */
  findByTarryId(tarryEventId: string): Promise<GoogleEvent | null>;
  getEvent(id: string): Promise<GoogleEvent | null>;
  insertEvent(body: Record<string, unknown>): Promise<GoogleEvent>;
  patchEvent(id: string, body: Record<string, unknown>): Promise<GoogleEvent | null>;
  deleteEvent(id: string): Promise<void>;
  watch(p: { channelId: string; address: string; token: string; ttlSeconds: number }): Promise<{ resourceId: string; expiresAtMs: number }>;
  stopChannel(channelId: string, resourceId: string): Promise<void>;
}

export type AccessRole = 'owner' | 'writer' | 'reader' | 'freeBusyReader';

/** One entry of calendarList. `id` is Google's calendar id (for the primary calendar an e-mail address). */
export interface CalendarListItem {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  accessRole: AccessRole;
  primary?: boolean;
  selected?: boolean;
  deleted?: boolean;
}

export interface CalendarListPort {
  /** every page of calendarList */
  listCalendars(): Promise<CalendarListItem[]>;
}

export const TARRY_EVENT_PROP = 'tarry_event_id';

/** fetch wrapper: JSON in/out, GoogleApiError on failure, null for 404/410 when `okMissing` */
function makeCall(accessToken: string, fetchImpl: typeof fetch) {
  return async function call(method: string, url: string, body?: unknown, okMissing = false): Promise<Record<string, unknown> | null> {
    const res = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return {};
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (res.ok) return data;
    if (okMissing && (res.status === 404 || res.status === 410)) return null;
    const err = data.error as { errors?: { reason?: string }[]; message?: string } | undefined;
    throw new GoogleApiError(res.status, err?.errors?.[0]?.reason ?? String(res.status), err?.message);
  };
}

export function createCalendarListApi(accessToken: string, fetchImpl: typeof fetch = fetch): CalendarListPort {
  const call = makeCall(accessToken, fetchImpl);
  return {
    async listCalendars() {
      const out: CalendarListItem[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({ maxResults: '250' });
        if (pageToken) q.set('pageToken', pageToken);
        const data = await call('GET', `${CALENDAR_API}/users/me/calendarList?${q}`);
        out.push(...((data?.items as CalendarListItem[] | undefined) ?? []));
        pageToken = data?.nextPageToken as string | undefined;
      } while (pageToken);
      return out;
    },
  };
}

export function createCalendarApi(accessToken: string, calendarId: string, fetchImpl: typeof fetch = fetch): CalendarPort {
  const cal = `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}`;

  const call = makeCall(accessToken, fetchImpl);

  return {
    async listEvents({ syncToken, pageToken, timeMin, timeMax }) {
      const q = new URLSearchParams({ maxResults: '250', singleEvents: 'true', showDeleted: 'true' });
      // Google refuses a time window together with a sync token: the window belongs to the full listing only
      if (syncToken) q.set('syncToken', syncToken);
      else {
        if (timeMin) q.set('timeMin', timeMin);
        if (timeMax) q.set('timeMax', timeMax);
      }
      if (pageToken) q.set('pageToken', pageToken);
      const data = await call('GET', `${cal}/events?${q}`);
      return {
        items: (data?.items as GoogleEvent[] | undefined) ?? [],
        nextPageToken: data?.nextPageToken as string | undefined,
        nextSyncToken: data?.nextSyncToken as string | undefined,
      };
    },
    async findByTarryId(id) {
      const q = new URLSearchParams({ privateExtendedProperty: `${TARRY_EVENT_PROP}=${id}`, maxResults: '1', showDeleted: 'false' });
      const data = await call('GET', `${cal}/events?${q}`);
      return ((data?.items as GoogleEvent[] | undefined) ?? [])[0] ?? null;
    },
    async getEvent(id) {
      const ev = await call('GET', `${cal}/events/${encodeURIComponent(id)}`, undefined, true);
      if (!ev || (ev as { status?: string }).status === 'cancelled') return null;
      return ev as unknown as GoogleEvent;
    },
    async insertEvent(body) {
      return (await call('POST', `${cal}/events`, body)) as unknown as GoogleEvent;
    },
    async patchEvent(id, body) {
      return (await call('PATCH', `${cal}/events/${encodeURIComponent(id)}`, body, true)) as unknown as GoogleEvent | null;
    },
    async deleteEvent(id) {
      await call('DELETE', `${cal}/events/${encodeURIComponent(id)}`, undefined, true);
    },
    async watch({ channelId, address, token, ttlSeconds }) {
      const data = await call('POST', `${cal}/events/watch`, {
        id: channelId,
        type: 'web_hook',
        address,
        token,
        params: { ttl: String(ttlSeconds) },
      });
      return { resourceId: String(data?.resourceId), expiresAtMs: Number(data?.expiration) };
    },
    async stopChannel(channelId, resourceId) {
      await call('POST', `${CALENDAR_API}/channels/stop`, { id: channelId, resourceId }, true);
    },
  };
}
