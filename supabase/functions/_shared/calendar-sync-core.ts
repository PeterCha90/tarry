// Two-way Google Calendar sync (PRD 5.4 CAL-2..4). Pure orchestration over injected ports so it is unit-testable.
//
//   Tarry -> Google : push()   called by the DB webhook trigger on calendar_events (or by a client)
//   Google -> Tarry : pull()   incremental sync with syncToken; triggered by Google push channels (webhook),
//                              the 10 minute poll (fallback) and right after connecting
//
// Echo protection: events created by Tarry carry private extended property tarry_event_id, rows written by a pull have
// synced_at = updated_at (DB trigger), and pushes compare content before patching, so a change never ping-pongs.

import { type CalendarPort, GoogleApiError, type GoogleEvent } from './google.ts';
import { type EventFields, type EventRow, fromGoogle, sameFields, tarryIdOf, toGoogle } from './calendar-map.ts';

export interface GoogleAccountRow {
  user_id: string;
  calendar_id: string;
  refresh_token: string;
  sync_token: string | null;
  channel_id: string | null;
  channel_resource_id: string | null;
  channel_expires_at: string | null;
  last_synced_at: string | null;
  sync_error: string | null;
}

export interface SyncStore {
  getAccount(userId: string): Promise<GoogleAccountRow | null>;
  getAccountByChannel(channelId: string): Promise<GoogleAccountRow | null>;
  listAccounts(): Promise<GoogleAccountRow[]>;
  updateAccount(userId: string, patch: Partial<Omit<GoogleAccountRow, 'user_id' | 'refresh_token'>>): Promise<void>;

  getEventById(userId: string, id: string): Promise<EventRow | null>;
  getEventByGoogleId(userId: string, googleId: string): Promise<EventRow | null>;
  /** synced events (google_event_id set) starting at or after `fromIso`, for deletion reconciliation */
  listSyncedEventsFrom(userId: string, fromIso: string): Promise<EventRow[]>;
  /** creates a row marked as pulled (synced_at = updated_at). `id` reuses a Tarry id. */
  insertPulled(userId: string, googleId: string, fields: EventFields): Promise<void>;
  updatePulled(eventId: string, googleId: string, fields: EventFields): Promise<void>;
  deleteEvent(eventId: string): Promise<void>;
  /** remember the Google id only (the row still has a local edit to push) */
  linkGoogleId(eventId: string, googleId: string): Promise<void>;
  /** record the Google id (+ synced_at when the row was not edited meanwhile, i.e. updated_at still equals `readUpdatedAt`) */
  markPushed(eventId: string, googleId: string, readUpdatedAt: string): Promise<void>;
}

export interface SyncContext {
  store: SyncStore;
  /** calendar client for an account; throws GoogleApiError(invalid_grant) when the grant is gone */
  calendarFor(account: GoogleAccountRow): Promise<CalendarPort>;
  now?: () => number;
  /** initial window of a full sync */
  initialLookbackDays?: number;
}

const DAY_MS = 86_400_000;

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

export async function pull(ctx: SyncContext, account: GoogleAccountRow): Promise<PullResult | { skipped: string }> {
  if (account.sync_error === 'invalid_grant') return { skipped: 'invalid_grant' };
  const now = ctx.now?.() ?? Date.now();
  const userId = account.user_id;
  let cal: CalendarPort;
  try {
    cal = await ctx.calendarFor(account);
  } catch (e) {
    if (await handleGrantError(ctx, userId, e)) return { skipped: 'invalid_grant' };
    throw e;
  }

  const result: PullResult = { fetched: 0, inserted: 0, updated: 0, deleted: 0, full: !account.sync_token };
  const timeMin = new Date(now - (ctx.initialLookbackDays ?? 90) * DAY_MS).toISOString();
  let syncToken = account.sync_token ?? undefined;
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;
  const seen = new Set<string>();
  let restarted = false;

  for (;;) {
    let page;
    try {
      page = await cal.listEvents({ syncToken, pageToken, timeMin: syncToken ? undefined : timeMin });
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 410 && syncToken && !restarted) {
        // sync token expired: forget it and do a full resync
        restarted = true;
        syncToken = undefined;
        pageToken = undefined;
        result.full = true;
        await ctx.store.updateAccount(userId, { sync_token: null });
        continue;
      }
      if (await handleGrantError(ctx, userId, e)) return { skipped: 'invalid_grant' };
      throw e;
    }
    for (const item of page.items) {
      result.fetched++;
      seen.add(item.id);
      await applyGoogleItem(ctx, userId, item, result);
    }
    if (page.nextPageToken) {
      pageToken = page.nextPageToken;
      continue;
    }
    nextSyncToken = page.nextSyncToken;
    break;
  }

  if (result.full) {
    // a full listing only contains live events: drop synced rows Google no longer has
    for (const row of await ctx.store.listSyncedEventsFrom(userId, timeMin)) {
      if (row.google_event_id && !seen.has(row.google_event_id)) {
        await ctx.store.deleteEvent(row.id);
        result.deleted++;
      }
    }
  }

  await ctx.store.updateAccount(userId, {
    sync_token: nextSyncToken ?? null,
    last_synced_at: new Date(now).toISOString(),
    sync_error: null,
  });
  return result;
}

async function applyGoogleItem(ctx: SyncContext, userId: string, item: GoogleEvent, r: PullResult): Promise<void> {
  const ownId = tarryIdOf(item);
  const existing = (await ctx.store.getEventByGoogleId(userId, item.id)) ??
    (ownId ? await ctx.store.getEventById(userId, ownId) : null);

  if (item.status === 'cancelled') {
    if (existing) {
      await ctx.store.deleteEvent(existing.id);
      r.deleted++;
    }
    return;
  }
  const fields = fromGoogle(item);
  if (!fields) return;

  if (!existing) {
    if (ownId) return;   // created by Tarry but the row is gone: its delete is on the way to Google
    await ctx.store.insertPulled(userId, item.id, fields);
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

  let cal: CalendarPort;
  try {
    cal = await ctx.calendarFor(account);
  } catch (e) {
    if (await handleGrantError(ctx, userId, e)) return { action: 'skipped', reason: 'invalid_grant' };
    throw e;
  }

  try {
    if (change.type === 'DELETE') {
      const gid = change.old_record?.google_event_id;
      if (!gid) return { action: 'skipped', reason: 'never_synced' };
      await cal.deleteEvent(gid);   // 404 / 410 are fine
      return { action: 'deleted', googleEventId: gid };
    }

    // always act on the current row, not the (possibly stale) webhook payload
    const row = await ctx.store.getEventById(userId, change.record!.id);
    if (!row) return { action: 'skipped', reason: 'row_gone' };
    if (row.synced_at !== null && row.synced_at === row.updated_at) return { action: 'skipped', reason: 'pulled_from_google' };

    const body = toGoogle(row);
    if (!row.google_event_id) {
      // a retried / racing push may already have created it
      const found = await cal.findByTarryId(row.id);
      if (found) return await syncExisting(ctx, cal, row, found);
      const created = await cal.insertEvent(body);
      await ctx.store.markPushed(row.id, created.id, row.updated_at);
      return { action: 'created', googleEventId: created.id };
    }
    const current = await cal.getEvent(row.google_event_id);
    if (!current) {
      // deleted in Google but edited in Tarry: the edit wins, recreate
      const created = await cal.insertEvent(body);
      await ctx.store.markPushed(row.id, created.id, row.updated_at);
      return { action: 'created', googleEventId: created.id };
    }
    return await syncExisting(ctx, cal, row, current);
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
// Push channels (events.watch)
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

/** Creates a fresh channel, then stops the previous one. Returns false when watching is not possible here. */
export async function ensureWatch(ctx: SyncContext, account: GoogleAccountRow, opts: WatchOptions): Promise<boolean> {
  if (!canWatch(opts.address)) return false;   // local dev: the poll fallback covers it
  const cal = await ctx.calendarFor(account);
  const old = { id: account.channel_id, resourceId: account.channel_resource_id };
  const channelId = opts.newChannelId?.() ?? crypto.randomUUID();
  const res = await cal.watch({
    channelId,
    address: opts.address,
    token: await opts.channelToken(channelId),
    ttlSeconds: CHANNEL_TTL_SECONDS,
  });
  await ctx.store.updateAccount(account.user_id, {
    channel_id: channelId,
    channel_resource_id: res.resourceId,
    channel_expires_at: new Date(res.expiresAtMs).toISOString(),
  });
  if (old.id && old.resourceId) {
    await cal.stopChannel(old.id, old.resourceId).catch((e) => console.warn('stop old channel failed', e));
  }
  return true;
}

export function needsRenewal(account: GoogleAccountRow, now: number): boolean {
  if (account.sync_error === 'invalid_grant') return false;
  if (!account.channel_id || !account.channel_expires_at) return true;
  return Date.parse(account.channel_expires_at) - now < RENEW_BEFORE_MS;
}

export async function stopWatch(ctx: SyncContext, account: GoogleAccountRow): Promise<void> {
  if (!account.channel_id || !account.channel_resource_id) return;
  const cal = await ctx.calendarFor(account);
  await cal.stopChannel(account.channel_id, account.channel_resource_id);
}
