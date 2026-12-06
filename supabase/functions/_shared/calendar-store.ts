// Supabase-backed implementations of the sync ports (service role).

import type { AdminClient } from './deps.ts';
import { decryptToken } from './crypto.ts';
import { requireEnv } from './env.ts';
import { HttpError } from './http.ts';
import { createCalendarApi, type GoogleOAuthConfig, refreshAccessToken } from './google.ts';
import type { EventFields, EventRow } from './calendar-map.ts';
import type { GoogleAccountRow, SyncContext, SyncStore } from './calendar-sync-core.ts';

const ACCOUNT_COLS =
  'user_id,calendar_id,refresh_token,sync_token,channel_id,channel_resource_id,channel_expires_at,last_synced_at,sync_error';
const EVENT_COLS = 'id,user_id,google_event_id,title,description,location,all_day,start_at,end_at,synced_at,updated_at';

function fail(what: string, message: string): never {
  throw new HttpError(500, `${what}_failed`, message);
}

export function makeSyncStore(admin: AdminClient): SyncStore {
  return {
    async getAccount(userId) {
      const { data, error } = await admin.from('google_accounts').select(ACCOUNT_COLS).eq('user_id', userId).maybeSingle();
      if (error) fail('account_lookup', error.message);
      return data as GoogleAccountRow | null;
    },
    async getAccountByChannel(channelId) {
      const { data, error } = await admin.from('google_accounts').select(ACCOUNT_COLS).eq('channel_id', channelId).maybeSingle();
      if (error) fail('account_lookup', error.message);
      return data as GoogleAccountRow | null;
    },
    async listAccounts() {
      const { data, error } = await admin.from('google_accounts').select(ACCOUNT_COLS);
      if (error) fail('account_list', error.message);
      return (data ?? []) as GoogleAccountRow[];
    },
    async updateAccount(userId, patch) {
      const { error } = await admin.from('google_accounts').update(patch).eq('user_id', userId);
      if (error) fail('account_update', error.message);
    },

    async getEventById(userId, id) {
      const { data, error } = await admin.from('calendar_events').select(EVENT_COLS).eq('user_id', userId).eq('id', id).maybeSingle();
      if (error) fail('event_lookup', error.message);
      return data as EventRow | null;
    },
    async getEventByGoogleId(userId, googleId) {
      const { data, error } = await admin.from('calendar_events').select(EVENT_COLS)
        .eq('user_id', userId).eq('google_event_id', googleId).maybeSingle();
      if (error) fail('event_lookup', error.message);
      return data as EventRow | null;
    },
    async listSyncedEventsFrom(userId, fromIso) {
      const { data, error } = await admin.from('calendar_events').select(EVENT_COLS)
        .eq('user_id', userId).not('google_event_id', 'is', null).gte('start_at', fromIso);
      if (error) fail('event_list', error.message);
      return (data ?? []) as EventRow[];
    },
    async insertPulled(userId, googleId, fields: EventFields) {
      const { error } = await admin.from('calendar_events').upsert(
        { user_id: userId, google_event_id: googleId, ...fields, synced_at: new Date().toISOString() },
        { onConflict: 'user_id,google_event_id' },
      );
      if (error) fail('event_insert', error.message);
    },
    async updatePulled(eventId, googleId, fields: EventFields) {
      const { error } = await admin.from('calendar_events')
        .update({ google_event_id: googleId, ...fields, synced_at: new Date().toISOString() })
        .eq('id', eventId);
      if (error) fail('event_update', error.message);
    },
    async deleteEvent(eventId) {
      const { error } = await admin.from('calendar_events').delete().eq('id', eventId);
      if (error) fail('event_delete', error.message);
    },
    async linkGoogleId(eventId, googleId) {
      const { error } = await admin.from('calendar_events').update({ google_event_id: googleId }).eq('id', eventId);
      if (error) fail('event_update', error.message);
    },
    async markPushed(eventId, googleId, readUpdatedAt) {
      // synced_at is stamped to updated_at by the DB trigger; only when the row is unchanged since we read it
      const { data, error } = await admin.from('calendar_events')
        .update({ google_event_id: googleId, synced_at: new Date().toISOString() })
        .eq('id', eventId)
        .eq('updated_at', readUpdatedAt)
        .select('id');
      if (error) fail('event_update', error.message);
      if (!data || data.length === 0) await this.linkGoogleId(eventId, googleId);
    },
  };
}

export function googleConfig(): GoogleOAuthConfig {
  return { clientId: requireEnv('GOOGLE_CLIENT_ID'), clientSecret: requireEnv('GOOGLE_CLIENT_SECRET') };
}

/** Builds a SyncContext: decrypts the stored refresh token, mints an access token per account (cached for the invocation). */
export function makeSyncContext(admin: AdminClient, fetchImpl: typeof fetch = fetch): SyncContext {
  const store = makeSyncStore(admin);
  const cache = new Map<string, { token: string; expiresAt: number }>();
  return {
    store,
    async calendarFor(account) {
      const hit = cache.get(account.user_id);
      let token = hit && hit.expiresAt > Date.now() + 60_000 ? hit.token : undefined;
      if (!token) {
        const refresh = await decryptToken(account.refresh_token, requireEnv('TOKEN_ENCRYPTION_KEY'), account.user_id);
        const res = await refreshAccessToken(googleConfig(), refresh, fetchImpl);
        token = res.access_token;
        cache.set(account.user_id, { token, expiresAt: Date.now() + res.expires_in * 1000 });
      }
      return createCalendarApi(token, account.calendar_id, fetchImpl);
    },
  };
}
