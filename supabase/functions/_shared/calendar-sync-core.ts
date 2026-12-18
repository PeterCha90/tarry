// Two-way Google Calendar sync (PRD 5.4 CAL-2..4). Pure orchestration over injected ports so it is unit-testable.
//
//   Tarry -> Google : push()   called by the DB webhook trigger on calendar_events (or by a client)
//   Google -> Tarry : pull()   incremental sync with syncToken; triggered by Google push channels (webhook),
//                              the 10 minute poll (fallback) and right after connecting
//
// Echo protection: events created by Tarry carry private extended property tarry_event_id, rows written by a pull have
// synced_at = updated_at (DB trigger), and pushes compare content before patching, so a change never ping-pongs.

import {
  type AccessRole,
  type CalendarListItem,
  type CalendarListPort,
  type CalendarPort,
  GoogleApiError,
  type GoogleEvent,
  type TokenResponse,
} from './google.ts';
import { type EventFields, type EventRow, fromGoogle, sameFields, tarryIdOf, toGoogle } from './calendar-map.ts';

/** Account level state. Per-calendar sync state lives in CalendarRow. */
export interface GoogleAccountRow {
  user_id: string;
  refresh_token: string;
  /** scope string Google granted; refreshed with every token refresh */
  granted_scopes: string | null;
  /** only account level problems ('invalid_grant') */
  sync_error: string | null;
}

export const PRIMARY = 'primary';

export interface CalendarRow {
  user_id: string;
  /** Google id; the account's primary calendar is always the literal 'primary' */
  calendar_id: string;
  summary: string;
  color: string | null;
  access_role: AccessRole;
  is_primary: boolean;
  selected: boolean;
  sync_token: string | null;
  channel_id: string | null;
  channel_resource_id: string | null;
  channel_expires_at: string | null;
  last_synced_at: string | null;
  sync_error: string | null;
}

export type CalendarPatch = Partial<Omit<CalendarRow, 'user_id' | 'calendar_id'>>;

export interface Tombstone {
  user_id: string;
  calendar_id: string;
  google_event_id: string;
  created_at: string;
}

export const isWritable = (c: Pick<CalendarRow, 'access_role'>): boolean => c.access_role === 'owner' || c.access_role === 'writer';

export interface SyncStore {
  getAccount(userId: string): Promise<GoogleAccountRow | null>;
  listAccounts(): Promise<GoogleAccountRow[]>;
  updateAccount(userId: string, patch: Partial<Pick<GoogleAccountRow, 'sync_error' | 'granted_scopes'>>): Promise<void>;

  getCalendar(userId: string, calendarId: string): Promise<CalendarRow | null>;
  getCalendarByChannel(channelId: string): Promise<CalendarRow | null>;
  listCalendars(userId: string): Promise<CalendarRow[]>;
  listAllCalendars(): Promise<CalendarRow[]>;
  insertCalendar(row: CalendarRow): Promise<void>;
  updateCalendar(userId: string, calendarId: string, patch: CalendarPatch): Promise<void>;
  deleteCalendar(userId: string, calendarId: string): Promise<void>;
  /** local delete of every event of a calendar: must NOT push deletes to Google nor leave tombstones */
  deleteCalendarEvents(userId: string, calendarId: string): Promise<void>;

  getEventById(userId: string, id: string): Promise<EventRow | null>;
  getEventByGoogleId(userId: string, calendarId: string, googleId: string): Promise<EventRow | null>;
  /** synced events (google_event_id set) of a calendar starting at or after `fromIso`, for deletion reconciliation */
  listSyncedEventsFrom(userId: string, calendarId: string, fromIso: string): Promise<EventRow[]>;
  /** creates a row marked as pulled (synced_at = updated_at). `id` reuses a Tarry id. */
  insertPulled(userId: string, calendarId: string, googleId: string, fields: EventFields): Promise<void>;
  /** the same for many rows in one request (a first sync has hundreds); stores without it insert one by one */
  insertPulledMany?(userId: string, calendarId: string, items: PulledInsert[]): Promise<void>;
  updatePulled(eventId: string, googleId: string, fields: EventFields): Promise<void>;
  /** local delete of one event (it is gone in Google already): no push, no tombstone */
  deleteEvent(eventId: string): Promise<void>;
  /** remember the Google id only (the row still has a local edit to push) */
  linkGoogleId(eventId: string, googleId: string): Promise<void>;
  /** record the Google id (+ synced_at when the row was not edited meanwhile, i.e. updated_at still equals `readUpdatedAt`) */
  markPushed(eventId: string, googleId: string, readUpdatedAt: string): Promise<void>;

  /** edits that never reached Google: not synced, last edited before `olderThanIso`, writable calendars only */
  listUnpushed(olderThanIso: string, limit: number): Promise<EventRow[]>;
  /** deletes that never reached Google, recorded before `olderThanIso` */
  listTombstones(olderThanIso: string, limit: number): Promise<Tombstone[]>;
  /** Google ids of the pending deletes of one calendar */
  listTombstoneIds(userId: string, calendarId: string): Promise<string[]>;
  deleteTombstone(userId: string, calendarId: string, googleEventId: string): Promise<void>;
}

export interface PulledInsert {
  googleId: string;
  fields: EventFields;
}

/** A full sync reads the calendar's rows once and writes new ones in batches, instead of two requests per event. */
interface FullSyncBatch {
  known: Map<string, EventRow>;
  inserts: Map<string, EventFields>;
}
const INSERT_BATCH = 200;
const BEGINNING = '0001-01-01T00:00:00.000Z';

async function flushInserts(ctx: SyncContext, userId: string, calendarId: string, batch: FullSyncBatch): Promise<void> {
  const items = [...batch.inserts].map(([googleId, fields]) => ({ googleId, fields }));
  batch.inserts.clear();
  if (items.length === 0) return;
  if (ctx.store.insertPulledMany) {
    try {
      await ctx.store.insertPulledMany(userId, calendarId, items);
      return;
    } catch (e) {
      console.error(`batch insert failed for ${userId}/${calendarId}, inserting one by one`, e);
    }
  }
  await mapLimit(items, 8, (it) => ctx.store.insertPulled(userId, calendarId, it.googleId, it.fields));
}

export interface SyncContext {
  store: SyncStore;
  /** calendar client for one calendar of an account; throws GoogleApiError(invalid_grant) when the grant is gone */
  calendarFor(account: GoogleAccountRow, calendarId: string): Promise<CalendarPort>;
  /** calendarList client of an account */
  calendarListFor(account: GoogleAccountRow): Promise<CalendarListPort>;
  now?: () => number;
  /** initial window of a full sync */
  initialLookbackDays?: number;
  /** how far ahead events are kept (default 730 days); the daily reconcile moves the window forward */
  horizonDays?: number;
}

/**
 * Access token provider: refreshes with the stored refresh token, caches per account for the invocation and records
 * the granted scope string whenever Google reports it (so connections learn which scopes they really have).
 */
export function createAccessTokenSource(deps: {
  store: Pick<SyncStore, 'updateAccount'>;
  decrypt: (account: GoogleAccountRow) => Promise<string>;
  refresh: (refreshToken: string) => Promise<TokenResponse>;
  now?: () => number;
}): (account: GoogleAccountRow) => Promise<string> {
  const cache = new Map<string, { token: string; expiresAt: number }>();
  return async (account) => {
    const now = deps.now?.() ?? Date.now();
    const hit = cache.get(account.user_id);
    if (hit && hit.expiresAt > now + 60_000) return hit.token;
    const res = await deps.refresh(await deps.decrypt(account));
    cache.set(account.user_id, { token: res.access_token, expiresAt: now + res.expires_in * 1000 });
    if (res.scope && res.scope !== account.granted_scopes) {
      await deps.store.updateAccount(account.user_id, { granted_scopes: res.scope })
        .catch((e) => console.warn('recording granted scopes failed', e));
    }
    return res.access_token;
  };
}

const DAY_MS = 86_400_000;
export const DEFAULT_HORIZON_DAYS = 730;

export interface PullResult {
  fetched: number;
  inserted: number;
  updated: number;
  deleted: number;
  full: boolean;
}

/** Marks the account unusable when Google revoked the grant; returns true when handled. */
async function handleGrantError(ctx: SyncContext, userId: string, e: unknown): Promise<boolean> {
  if (e instanceof GoogleApiError && e.isInvalidGrant) {
    await ctx.store.updateAccount(userId, { sync_error: 'invalid_grant' });
    return true;
  }
  return false;
}

export async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
  }));
}

// ---------------------------------------------------------------------------------------------
// Calendar discovery (calendarList)
// ---------------------------------------------------------------------------------------------

export interface DiscoverResult {
  /** false when calendarList was not available (scope missing): only 'primary' is synced */
  listed: boolean;
  added: number;
  updated: number;
  removed: number;
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function primaryRow(userId: string): CalendarRow {
  return {
    user_id: userId, calendar_id: PRIMARY, summary: '', color: null, access_role: 'owner', is_primary: true,
    selected: true, sync_token: null, channel_id: null, channel_resource_id: null, channel_expires_at: null,
    last_synced_at: null, sync_error: null,
  };
}

/**
 * Mirrors Google's calendarList into google_calendars. New calendars start with Google's own `selected` flag, an
 * existing row keeps the user's choice. Calendars that left the list lose their row and events (local only).
 * Without the calendarlist scope (403) the sync carries on with the primary calendar.
 */
export async function discoverCalendars(ctx: SyncContext, account: GoogleAccountRow): Promise<DiscoverResult | { skipped: string }> {
  const userId = account.user_id;
  const store = ctx.store;
  const out: DiscoverResult = { listed: false, added: 0, updated: 0, removed: 0 };
  const existing = new Map((await store.listCalendars(userId)).map((c) => [c.calendar_id, c]));
  const ensurePrimary = async () => {
    if (!existing.has(PRIMARY)) {
      const row = primaryRow(userId);
      await store.insertCalendar(row);
      existing.set(PRIMARY, row);
      out.added++;
    }
  };

  let items: CalendarListItem[];
  try {
    items = await (await ctx.calendarListFor(account)).listCalendars();
  } catch (e) {
    if (await handleGrantError(ctx, userId, e)) return { skipped: 'invalid_grant' };
    if (e instanceof GoogleApiError && e.status === 403) {
      console.warn('calendarList not permitted (scope missing?), syncing the primary calendar only');
      await ensurePrimary();
      return out;
    }
    throw e;
  }
  out.listed = true;

  const keep = new Set<string>();
  for (const item of items) {
    if (item.deleted || item.accessRole === 'freeBusyReader') continue;
    const calendarId = item.primary ? PRIMARY : item.id;
    keep.add(calendarId);
    const meta = {
      summary: item.summaryOverride ?? item.summary ?? '',
      color: item.backgroundColor && COLOR_RE.test(item.backgroundColor) ? item.backgroundColor.toLowerCase() : null,
      access_role: item.accessRole,
      is_primary: calendarId === PRIMARY,
    };
    const old = existing.get(calendarId);
    if (!old) {
      await store.insertCalendar({
        ...primaryRow(userId), ...meta, calendar_id: calendarId, selected: calendarId === PRIMARY || item.selected === true,
      });
      out.added++;
    } else if (
      old.summary !== meta.summary || old.color !== meta.color || old.access_role !== meta.access_role ||
      old.is_primary !== meta.is_primary
    ) {
      await store.updateCalendar(userId, calendarId, meta);   // never `selected`: that is the user's choice
      out.updated++;
    }
  }
  if (!keep.has(PRIMARY)) await ensurePrimary();   // listing without a primary entry: keep the account usable

  for (const [calendarId, cal] of existing) {
    if (keep.has(calendarId) || calendarId === PRIMARY) continue;
    await stopCalendarChannel(ctx, account, cal).catch((e) => console.warn('stop channel failed', e));
    await store.deleteCalendarEvents(userId, calendarId);
    await store.deleteCalendar(userId, calendarId);
    out.removed++;
  }
  return out;
}

/**
 * A deselected calendar: stop its channel, forget its sync position and drop its events locally (Google keeps
 * them). The primary calendar keeps the events Google never received: they exist nowhere else.
 */
export async function applyDeselected(ctx: SyncContext, account: GoogleAccountRow, cal: CalendarRow): Promise<void> {
  await stopCalendarChannel(ctx, account, cal).catch((e) => console.warn('stop channel failed', e));
  if (cal.sync_token) await ctx.store.updateCalendar(cal.user_id, cal.calendar_id, { sync_token: null });
  await ctx.store.deleteCalendarEvents(cal.user_id, cal.calendar_id);
}

// ---------------------------------------------------------------------------------------------
// Google -> Tarry, one calendar
// ---------------------------------------------------------------------------------------------

export async function pull(
  ctx: SyncContext,
  account: GoogleAccountRow,
  calendar: CalendarRow,
): Promise<PullResult | { skipped: string }> {
  if (account.sync_error === 'invalid_grant') return { skipped: 'invalid_grant' };
  if (!calendar.selected) return { skipped: 'deselected' };
  const now = ctx.now?.() ?? Date.now();
  const userId = account.user_id;
  const calendarId = calendar.calendar_id;
  let cal: CalendarPort;
  try {
    cal = await ctx.calendarFor(account, calendarId);
  } catch (e) {
    if (await handleGrantError(ctx, userId, e)) return { skipped: 'invalid_grant' };
    throw e;
  }

  const result: PullResult = { fetched: 0, inserted: 0, updated: 0, deleted: 0, full: !calendar.sync_token };
  const timeMin = new Date(now - (ctx.initialLookbackDays ?? 90) * DAY_MS).toISOString();
  // Repeating events are listed one row per occurrence. Without an end Google goes on for decades, and the first
  // sync of a busy calendar then never finishes within one invocation.
  const horizonMs = now + (ctx.horizonDays ?? DEFAULT_HORIZON_DAYS) * DAY_MS;
  const timeMax = new Date(horizonMs).toISOString();
  let syncToken = calendar.sync_token ?? undefined;
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;
  const seen = new Set<string>();
  const pendingDeletes = new Set(await ctx.store.listTombstoneIds(userId, calendarId));
  // first pull since the calendar was switched on: Tarry-made events whose rows were dropped with it come back
  const restoreOwn = !calendar.last_synced_at;
  let restarted = false;
  let batch: FullSyncBatch | null = null;

  for (;;) {
    if (!syncToken && !batch) {
      const rows = await ctx.store.listSyncedEventsFrom(userId, calendarId, BEGINNING);
      batch = { known: new Map(rows.map((row) => [row.google_event_id as string, row])), inserts: new Map() };
    }
    let page;
    try {
      page = await cal.listEvents({ syncToken, pageToken, ...(syncToken ? {} : { timeMin, timeMax }) });
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 410 && syncToken && !restarted) {
        // sync token expired: forget it and do a full resync
        restarted = true;
        syncToken = undefined;
        pageToken = undefined;
        result.full = true;
        await ctx.store.updateCalendar(userId, calendarId, { sync_token: null });
        continue;
      }
      if (await handleGrantError(ctx, userId, e)) return { skipped: 'invalid_grant' };
      if (e instanceof GoogleApiError) {
        await ctx.store.updateCalendar(userId, calendarId, { sync_error: `google_${e.status}` }).catch(() => {});
      }
      throw e;
    }
    for (const item of page.items) {
      result.fetched++;
      seen.add(item.id);
      await applyGoogleItem(ctx, userId, calendarId, item, result, pendingDeletes, restoreOwn, horizonMs, batch);
    }
    if (batch && batch.inserts.size >= INSERT_BATCH) await flushInserts(ctx, userId, calendarId, batch);
    if (page.nextPageToken) {
      pageToken = page.nextPageToken;
      continue;
    }
    nextSyncToken = page.nextSyncToken;
    break;
  }

  if (batch) await flushInserts(ctx, userId, calendarId, batch);

  if (result.full) {
    // a full listing only contains live events: drop synced rows Google no longer has
    const fromMs = Date.parse(timeMin);
    const vanished = [...(batch?.known.values() ?? [])]
      .filter((row) => Date.parse(row.start_at) >= fromMs && row.google_event_id && !seen.has(row.google_event_id));
    await mapLimit(vanished, 8, async (row) => {
      await ctx.store.deleteEvent(row.id);
      result.deleted++;
    });
  }

  await ctx.store.updateCalendar(userId, calendarId, {
    sync_token: nextSyncToken ?? null,
    last_synced_at: new Date(now).toISOString(),
    sync_error: null,
  });
  return result;
}

async function applyGoogleItem(
  ctx: SyncContext,
  userId: string,
  calendarId: string,
  item: GoogleEvent,
  r: PullResult,
  pendingDeletes: Set<string>,
  restoreOwn = false,
  horizonMs = Infinity,
  batch: FullSyncBatch | null = null,
): Promise<void> {
  const ownId = tarryIdOf(item);
  const byGoogle = batch ? batch.known.get(item.id) ?? null : await ctx.store.getEventByGoogleId(userId, calendarId, item.id);
  const byOwn = byGoogle ? null : ownId ? await ctx.store.getEventById(userId, ownId) : null;
  if (byOwn && byOwn.calendar_id !== calendarId) return;   // the same Tarry event seen through another calendar
  const existing = byGoogle ?? byOwn;

  if (item.status === 'cancelled') {
    batch?.inserts.delete(item.id);
    if (existing) {
      await ctx.store.deleteEvent(existing.id);
      r.deleted++;
    } else if (pendingDeletes.has(item.id)) {
      await ctx.store.deleteTombstone(userId, calendarId, item.id);   // Google confirms the delete
      pendingDeletes.delete(item.id);
    }
    return;
  }
  const fields = fromGoogle(item);
  if (!fields) return;

  if (!existing) {
    // an incremental listing has no time window: occurrences past the horizon wait for the daily reconcile
    if (Date.parse(fields.start_at) > horizonMs) return;
    // created by Tarry but the row is gone: normally its delete is on the way to Google. Right after the calendar
    // was switched on the row went with the calendar instead (a local delete), so Google's copy is taken back.
    if (ownId && !restoreOwn) return;
    if (pendingDeletes.has(item.id)) return;   // deleted in Tarry, the delete has not reached Google yet: do not resurrect
    if (batch) {
      if (!batch.inserts.has(item.id)) r.inserted++;
      batch.inserts.set(item.id, fields);
      return;
    }
    await ctx.store.insertPulled(userId, calendarId, item.id, fields);
    r.inserted++;
    return;
  }
  if (existing.google_event_id === item.id && sameFields(existing, fields)) return;   // nothing to do (also our own echo)

  // unpushed local edit newer than Google's version wins; its push is already queued
  const localEditPending = existing.synced_at === null || Date.parse(existing.synced_at) < Date.parse(existing.updated_at);
  if (localEditPending && item.updated && Date.parse(existing.updated_at) > Date.parse(item.updated)) {
    if (!existing.google_event_id) await ctx.store.linkGoogleId(existing.id, item.id);
    return;
  }
  await ctx.store.updatePulled(existing.id, item.id, fields);
  r.updated++;
}

// ---------------------------------------------------------------------------------------------
// Whole account
// ---------------------------------------------------------------------------------------------

export interface AccountSyncResult {
  discovery: DiscoverResult | { skipped: string };
  calendars: { calendar_id: string; result?: PullResult | { skipped: string }; error?: string; watching?: boolean }[];
}

/**
 * Discovery, then every selected calendar is pulled (a failing calendar does not stop the others), deselected ones
 * are cleaned up. With `watch` each selected calendar also gets / keeps its push channel.
 * `onlyNeverSynced` pulls just the calendars without a completed sync (hourly renew: new calendars).
 */
export async function syncAccount(
  ctx: SyncContext,
  account: GoogleAccountRow,
  opts: { watch?: WatchOptions; onlyNeverSynced?: boolean } = {},
): Promise<AccountSyncResult> {
  const discovery = await discoverCalendars(ctx, account);
  const out: AccountSyncResult = { discovery, calendars: [] };
  if ('skipped' in discovery) return out;
  const now = ctx.now?.() ?? Date.now();
  for (const cal of await ctx.store.listCalendars(account.user_id)) {
    const entry: AccountSyncResult['calendars'][number] = { calendar_id: cal.calendar_id };
    out.calendars.push(entry);
    try {
      if (!cal.selected) {
        await applyDeselected(ctx, account, cal);
        continue;
      }
      if (!opts.onlyNeverSynced || !cal.last_synced_at) entry.result = await pull(ctx, account, cal);
      if (opts.watch) {
        const fresh = (await ctx.store.getCalendar(cal.user_id, cal.calendar_id)) ?? cal;
        if (needsRenewal(fresh, now)) entry.watching = await ensureWatch(ctx, account, fresh, opts.watch);
        else entry.watching = true;
      }
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e);
      console.error(`calendar sync failed for ${cal.user_id}/${cal.calendar_id}`, e);
    }
  }
  return out;
}

/** Forget every selected calendar's sync token and pull again from scratch (daily self-heal). */
export async function reconcileAccount(ctx: SyncContext, account: GoogleAccountRow): Promise<number> {
  let n = 0;
  for (const cal of await ctx.store.listCalendars(account.user_id)) {
    if (!cal.selected) continue;
    try {
      await ctx.store.updateCalendar(cal.user_id, cal.calendar_id, { sync_token: null });
      await pull(ctx, account, { ...cal, sync_token: null });
      n++;
    } catch (e) {
      console.error(`reconcile failed for ${cal.user_id}/${cal.calendar_id}`, e);
    }
  }
  return n;
}

// ---------------------------------------------------------------------------------------------
// Tarry -> Google
// ---------------------------------------------------------------------------------------------

export interface PushChange {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  record?: { id: string; user_id: string } & Partial<EventRow>;
  old_record?: { id: string; user_id: string; google_event_id?: string | null } & Partial<EventRow>;
}

export type PushResult =
  | { action: 'created' | 'updated' | 'unchanged' | 'deleted'; googleEventId: string }
  | { action: 'skipped'; reason: string };

export async function push(ctx: SyncContext, change: PushChange): Promise<PushResult> {
  const userId = (change.record ?? change.old_record)?.user_id;
  if (!userId) return { action: 'skipped', reason: 'no_user' };
  const account = await ctx.store.getAccount(userId);
  if (!account) return { action: 'skipped', reason: 'no_google_account' };
  if (account.sync_error === 'invalid_grant') return { action: 'skipped', reason: 'invalid_grant' };

  const isDelete = change.type === 'DELETE';
  const gid = change.old_record?.google_event_id;
  let row: EventRow | null = null;
  let calendarId: string;
  if (isDelete) {
    if (!gid) return { action: 'skipped', reason: 'never_synced' };
    calendarId = change.old_record?.calendar_id ?? PRIMARY;
  } else {
    // always act on the current row, not the (possibly stale) webhook payload
    row = await ctx.store.getEventById(userId, change.record!.id);
    if (!row) return { action: 'skipped', reason: 'row_gone' };
    if (row.synced_at !== null && row.synced_at === row.updated_at) return { action: 'skipped', reason: 'pulled_from_google' };
    calendarId = row.calendar_id ?? PRIMARY;
  }

  // nothing to do for a calendar we cannot (or must not) write to: a pending delete is dropped, not retried forever
  const calendar = await ctx.store.getCalendar(userId, calendarId);
  const unwritable = !calendar ? 'calendar_missing' : !calendar.selected ? 'calendar_deselected' : !isWritable(calendar) ? 'read_only_calendar' : null;
  if (unwritable) {
    if (isDelete) await ctx.store.deleteTombstone(userId, calendarId, gid!);
    return { action: 'skipped', reason: unwritable };
  }

  let cal: CalendarPort;
  try {
    cal = await ctx.calendarFor(account, calendarId);
  } catch (e) {
    if (await handleGrantError(ctx, userId, e)) return { action: 'skipped', reason: 'invalid_grant' };
    throw e;
  }

  try {
    if (isDelete) {
      await cal.deleteEvent(gid!);   // 404 / 410 are fine
      await ctx.store.deleteTombstone(userId, calendarId, gid!);
      return { action: 'deleted', googleEventId: gid! };
    }

    const r = row!;
    const body = toGoogle(r);
    if (!r.google_event_id) {
      // a retried / racing push may already have created it
      const found = await cal.findByTarryId(r.id);
      if (found) return await syncExisting(ctx, cal, r, found);
      const created = await cal.insertEvent(body);
      await ctx.store.markPushed(r.id, created.id, r.updated_at);
      return { action: 'created', googleEventId: created.id };
    }
    const current = await cal.getEvent(r.google_event_id);
    if (!current) {
      // deleted in Google but edited in Tarry: the edit wins, recreate
      const created = await cal.insertEvent(body);
      await ctx.store.markPushed(r.id, created.id, r.updated_at);
      return { action: 'created', googleEventId: created.id };
    }
    return await syncExisting(ctx, cal, r, current);
  } catch (e) {
    if (await handleGrantError(ctx, userId, e)) return { action: 'skipped', reason: 'invalid_grant' };
    throw e;
  }
}

async function syncExisting(ctx: SyncContext, cal: CalendarPort, row: EventRow, google: GoogleEvent): Promise<PushResult> {
  const theirs = fromGoogle(google);
  if (theirs && sameFields(row, theirs)) {
    await ctx.store.markPushed(row.id, google.id, row.updated_at);
    return { action: 'unchanged', googleEventId: google.id };
  }
  const patched = await cal.patchEvent(google.id, toGoogle(row));
  const gid = patched?.id ?? google.id;
  await ctx.store.markPushed(row.id, gid, row.updated_at);
  return { action: 'updated', googleEventId: gid };
}

// ---------------------------------------------------------------------------------------------
// Retry sweep: pushes that never reached Google (pg_net is fire and forget)
// ---------------------------------------------------------------------------------------------

/** an edit / delete younger than this is still being handled by its own immediate push */
export const RETRY_MIN_AGE_MS = 2 * 60_000;
export const RETRY_BATCH = 50;

/** true when the row's last edit never reached Google and is old enough to be retried */
export function needsPush(row: Pick<EventRow, 'synced_at' | 'updated_at'>, now: number, minAgeMs = RETRY_MIN_AGE_MS): boolean {
  const unsynced = row.synced_at === null || Date.parse(row.synced_at) < Date.parse(row.updated_at);
  return unsynced && Date.parse(row.updated_at) < now - minAgeMs;
}

export interface RetrySummary {
  pushed: number;
  deleted: number;
  skipped: number;
  failed: number;
}

export async function retrySweep(ctx: SyncContext, opts: { now?: number; limit?: number; minAgeMs?: number } = {}): Promise<RetrySummary> {
  const now = opts.now ?? ctx.now?.() ?? Date.now();
  const limit = opts.limit ?? RETRY_BATCH;
  const minAge = opts.minAgeMs ?? RETRY_MIN_AGE_MS;
  const cutoff = new Date(now - minAge).toISOString();
  const out: RetrySummary = { pushed: 0, deleted: 0, skipped: 0, failed: 0 };
  const count = (r: PushResult) => {
    if (r.action === 'skipped') out.skipped++;
    else if (r.action === 'deleted') out.deleted++;
    else out.pushed++;
  };

  const rows = (await ctx.store.listUnpushed(cutoff, limit)).filter((r) => needsPush(r, now, minAge));
  await mapLimit(rows, 4, async (r) => {
    try {
      count(await push(ctx, { type: 'UPDATE', record: { id: r.id, user_id: r.user_id } }));
    } catch (e) {
      out.failed++;
      console.error(`retry push failed for event ${r.id}`, e);
    }
  });

  const tombs = await ctx.store.listTombstones(cutoff, limit);
  await mapLimit(tombs, 4, async (t) => {
    try {
      count(await push(ctx, {
        type: 'DELETE',
        old_record: { id: t.google_event_id, user_id: t.user_id, calendar_id: t.calendar_id, google_event_id: t.google_event_id },
      }));
    } catch (e) {
      out.failed++;
      console.error(`retry delete failed for ${t.user_id}/${t.google_event_id}`, e);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Push channels (events.watch), one per selected calendar
// ---------------------------------------------------------------------------------------------

export const CHANNEL_TTL_SECONDS = 7 * 24 * 3600;
/** channels are replaced when they expire within this window */
export const RENEW_BEFORE_MS = 36 * 3600_000;

export interface WatchOptions {
  /** public https URL of calendar-sync/webhook; Google refuses anything else */
  address: string;
  channelToken: (channelId: string) => Promise<string>;
  newChannelId?: () => string;
}

export function canWatch(address: string): boolean {
  return address.startsWith('https://');
}

/** Creates a fresh channel for the calendar, then stops the previous one. Returns false when watching is not possible here. */
export async function ensureWatch(ctx: SyncContext, account: GoogleAccountRow, calendar: CalendarRow, opts: WatchOptions): Promise<boolean> {
  if (!canWatch(opts.address)) return false;   // local dev: the poll fallback covers it
  const cal = await ctx.calendarFor(account, calendar.calendar_id);
  const old = { id: calendar.channel_id, resourceId: calendar.channel_resource_id };
  const channelId = opts.newChannelId?.() ?? crypto.randomUUID();
  const res = await cal.watch({
    channelId,
    address: opts.address,
    token: await opts.channelToken(channelId),
    ttlSeconds: CHANNEL_TTL_SECONDS,
  });
  await ctx.store.updateCalendar(calendar.user_id, calendar.calendar_id, {
    channel_id: channelId,
    channel_resource_id: res.resourceId,
    channel_expires_at: new Date(res.expiresAtMs).toISOString(),
  });
  if (old.id && old.resourceId) {
    await cal.stopChannel(old.id, old.resourceId).catch((e) => console.warn('stop old channel failed', e));
  }
  return true;
}

/** Selected calendars need a channel that does not expire soon; deselected ones need none. */
export function needsRenewal(calendar: Pick<CalendarRow, 'selected' | 'channel_id' | 'channel_expires_at'>, now: number): boolean {
  if (!calendar.selected) return false;
  if (!calendar.channel_id || !calendar.channel_expires_at) return true;
  return Date.parse(calendar.channel_expires_at) - now < RENEW_BEFORE_MS;
}

/** Stops the calendar's channel at Google and forgets it. */
export async function stopCalendarChannel(ctx: SyncContext, account: GoogleAccountRow, calendar: CalendarRow): Promise<void> {
  if (!calendar.channel_id) return;
  try {
    if (calendar.channel_resource_id) {
      const cal = await ctx.calendarFor(account, calendar.calendar_id);
      await cal.stopChannel(calendar.channel_id, calendar.channel_resource_id);
    }
  } finally {
    await ctx.store.updateCalendar(calendar.user_id, calendar.calendar_id, {
      channel_id: null, channel_resource_id: null, channel_expires_at: null,
    });
  }
}

/** Stops every channel of the account (disconnect). Best effort per calendar. */
export async function stopAllWatches(ctx: SyncContext, account: GoogleAccountRow): Promise<void> {
  for (const cal of await ctx.store.listCalendars(account.user_id)) {
    await stopCalendarChannel(ctx, account, cal).catch((e) => console.warn('stop channel failed', e));
  }
}
