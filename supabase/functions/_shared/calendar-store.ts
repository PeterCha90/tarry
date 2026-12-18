import type { AdminClient } from './deps.ts';
import { decryptToken } from './crypto.ts';
import { requireEnv } from './env.ts';
import { HttpError } from './http.ts';
import { createCalendarApi, createCalendarListApi, type GoogleOAuthConfig, refreshAccessToken } from './google.ts';
import type { EventFields, EventRow } from './calendar-map.ts';
import {
  type CalendarRow,
  createAccessTokenSource,
  type GoogleAccountRow,
  type SyncContext,
  type SyncStore,
  type Tombstone,
} from './calendar-sync-core.ts';

const ACCOUNT_COLS = 'user_id,refresh_token,granted_scopes,sync_error';
const CALENDAR_COLS =
  'user_id,calendar_id,summary,color,access_role,is_primary,selected,sync_token,channel_id,channel_resource_id,channel_expires_at,last_synced_at,sync_error';
const EVENT_COLS =
  'id,user_id,calendar_id,google_event_id,title,description,location,all_day,start_at,end_at,synced_at,updated_at';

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
    async listAccounts() {
      const { data, error } = await admin.from('google_accounts').select(ACCOUNT_COLS);
      if (error) fail('account_list', error.message);
      return (data ?? []) as GoogleAccountRow[];
    },
    async updateAccount(userId, patch) {
      const { error } = await admin.from('google_accounts').update(patch).eq('user_id', userId);
      if (error) fail('account_update', error.message);
    },

    async getCalendar(userId, calendarId) {
      const { data, error } = await admin.from('google_calendars').select(CALENDAR_COLS)
        .eq('user_id', userId).eq('calendar_id', calendarId).maybeSingle();
      if (error) fail('calendar_lookup', error.message);
      return data as CalendarRow | null;
    },
    async getCalendarByChannel(channelId) {
      const { data, error } = await admin.from('google_calendars').select(CALENDAR_COLS).eq('channel_id', channelId).maybeSingle();
      if (error) fail('calendar_lookup', error.message);
      return data as CalendarRow | null;
    },
    async listCalendars(userId) {
      const { data, error } = await admin.from('google_calendars').select(CALENDAR_COLS).eq('user_id', userId).order('calendar_id');
      if (error) fail('calendar_list', error.message);
      return (data ?? []) as CalendarRow[];
    },
    async listAllCalendars() {
      const { data, error } = await admin.from('google_calendars').select(CALENDAR_COLS);
      if (error) fail('calendar_list', error.message);
      return (data ?? []) as CalendarRow[];
    },
    async insertCalendar(row) {
      const { error } = await admin.from('google_calendars').upsert(row, { onConflict: 'user_id,calendar_id', ignoreDuplicates: true });
      if (error) fail('calendar_insert', error.message);
    },
    async updateCalendar(userId, calendarId, patch) {
      const { error } = await admin.from('google_calendars').update(patch).eq('user_id', userId).eq('calendar_id', calendarId);
      if (error) fail('calendar_update', error.message);
    },
    async deleteCalendar(userId, calendarId) {
      const { error } = await admin.from('google_calendars').delete().eq('user_id', userId).eq('calendar_id', calendarId);
      if (error) fail('calendar_delete', error.message);
    },
    async deleteCalendarEvents(userId, calendarId) {
      // security definer rpc: marks the transaction so the delete trigger neither pushes to Google nor writes tombstones
      const { error } = await admin.rpc('delete_calendar_events_local', { p_user_id: userId, p_calendar_id: calendarId });
      if (error) fail('event_delete', error.message);
    },

    async getEventById(userId, id) {
      const { data, error } = await admin.from('calendar_events').select(EVENT_COLS).eq('user_id', userId).eq('id', id).maybeSingle();
      if (error) fail('event_lookup', error.message);
      return data as EventRow | null;
    },
    async getEventByGoogleId(userId, calendarId, googleId) {
      const { data, error } = await admin.from('calendar_events').select(EVENT_COLS)
        .eq('user_id', userId).eq('calendar_id', calendarId).eq('google_event_id', googleId).maybeSingle();
      if (error) fail('event_lookup', error.message);
      return data as EventRow | null;
    },
    async listSyncedEventsFrom(userId, calendarId, fromIso) {
      // the API returns at most 1000 rows per request: read every page, or a big calendar keeps rows Google dropped
      const PAGE = 1000;
      const rows: EventRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await admin.from('calendar_events').select(EVENT_COLS)
          .eq('user_id', userId).eq('calendar_id', calendarId).not('google_event_id', 'is', null).gte('start_at', fromIso)
          .order('id', { ascending: true }).range(from, from + PAGE - 1);
        if (error) fail('event_list', error.message);
        rows.push(...((data ?? []) as EventRow[]));
        if (!data || data.length < PAGE) return rows;
      }
    },
    async insertPulled(userId, calendarId, googleId, fields: EventFields) {
      const { error } = await admin.from('calendar_events').upsert(
        { user_id: userId, calendar_id: calendarId, google_event_id: googleId, ...fields, synced_at: new Date().toISOString() },
        { onConflict: 'user_id,calendar_id,google_event_id' },
      );
      if (error) fail('event_insert', error.message);
    },
    async insertPulledMany(userId, calendarId, items) {
      const syncedAt = new Date().toISOString();
      const { error } = await admin.from('calendar_events').upsert(
        items.map((it) => ({ user_id: userId, calendar_id: calendarId, google_event_id: it.googleId, ...it.fields, synced_at: syncedAt })),
        { onConflict: 'user_id,calendar_id,google_event_id' },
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
      const { error } = await admin.rpc('delete_event_local', { p_event_id: eventId });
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

    async listUnpushed(olderThanIso, limit) {
      const { data, error } = await admin.rpc('calendar_events_needing_push', { p_older_than: olderThanIso, p_limit: limit });
      if (error) fail('event_list', error.message);
      return (data ?? []) as EventRow[];
    },
    async listTombstones(olderThanIso, limit) {
      const { data, error } = await admin.from('calendar_event_tombstones').select('user_id,calendar_id,google_event_id,created_at')
        .lt('created_at', olderThanIso).order('created_at').limit(limit);
      if (error) fail('tombstone_list', error.message);
      return (data ?? []) as Tombstone[];
    },
    async listTombstoneIds(userId, calendarId) {
      const { data, error } = await admin.from('calendar_event_tombstones').select('google_event_id')
        .eq('user_id', userId).eq('calendar_id', calendarId);
      if (error) fail('tombstone_list', error.message);
      return (data ?? []).map((r: { google_event_id: string }) => r.google_event_id);
    },
    async deleteTombstone(userId, calendarId, googleEventId) {
      const { error } = await admin.from('calendar_event_tombstones').delete()
        .eq('user_id', userId).eq('calendar_id', calendarId).eq('google_event_id', googleEventId);
      if (error) fail('tombstone_delete', error.message);
    },
  };
}

export function googleConfig(): GoogleOAuthConfig {
  return { clientId: requireEnv('GOOGLE_CLIENT_ID'), clientSecret: requireEnv('GOOGLE_CLIENT_SECRET') };
}

/** Builds a SyncContext: decrypts the stored refresh token, mints an access token per account (cached for the invocation). */
export function makeSyncContext(admin: AdminClient, fetchImpl: typeof fetch = fetch): SyncContext {
  const store = makeSyncStore(admin);
  const accessToken = createAccessTokenSource({
    store,
    decrypt: (account) => decryptToken(account.refresh_token, requireEnv('TOKEN_ENCRYPTION_KEY'), account.user_id),
    refresh: (refreshToken) => refreshAccessToken(googleConfig(), refreshToken, fetchImpl),
  });
  return {
    store,
    async calendarFor(account, calendarId) {
      return createCalendarApi(await accessToken(account), calendarId, fetchImpl);
    },
    async calendarListFor(account) {
      return createCalendarListApi(await accessToken(account), fetchImpl);
    },
  };
}
