import type { Authenticate } from '../_shared/auth.ts';
import { isServiceCall, requireServiceRole } from '../_shared/auth.ts';
import { timingSafeEqualStr } from '../_shared/crypto.ts';
import { HttpError, json, readJson, requireMethod, str, subpath, withErrors } from '../_shared/http.ts';
import {
  applyDeselected,
  ensureWatch,
  type GoogleAccountRow,
  mapLimit,
  PRIMARY,
  pull,
  push,
  type PushChange,
  reconcileAccount,
  retrySweep,
  type SyncContext,
  syncAccount,
  type WatchOptions,
  needsRenewal,
} from '../_shared/calendar-sync-core.ts';

export const FN = 'calendar-sync';
/** accounts not synced for this long are pulled by the poll (Google push is the fast path) */
export const POLL_STALE_MS = 9 * 60_000;

export interface CalendarSyncDeps {
  authenticate: Authenticate;
  serviceRoleKey: () => string;
  ctx: SyncContext;
  watch: () => Promise<WatchOptions>;
  /** expected X-Goog-Channel-Token for a channel */
  channelToken: (channelId: string) => Promise<string>;
  now?: () => number;
}

/**
 * Routes (function `calendar-sync`):
 *   POST push     service role  DB webhook body { type, record, old_record }   Tarry -> Google
 *                 user JWT      { event_id }                                    client-initiated push of one event
 *   POST webhook  Google        X-Goog-* headers (channel token verified)       Google -> Tarry (that channel's calendar only)
 *   POST sync     user JWT      discover calendars, pull every selected one (+ make sure push channels exist)
 *   POST poll     service role  fallback: pull every selected calendar not synced recently
 *   POST renew    service role  hourly: discover calendars, replace expiring channels, stop channels of deselected ones
 *   POST retry    service role  every 5 min: re-push edits / deletes that never reached Google
 *   POST reconcile service role daily: drop every selected calendar's sync token and pull from scratch
 *   POST selection service role {user_id, calendar_id}: a calendar was selected / deselected (DB trigger)
 */
export function createHandler(deps: CalendarSyncDeps) {
  return withErrors(async (req) => {
    const route = subpath(req, FN);
    const now = deps.now?.() ?? Date.now();

    if (route === 'webhook') return await webhook(deps, req);

    requireMethod(req, 'POST');
    if (route === 'push') return await pushRoute(deps, req);
    if (route === 'sync') return await syncRoute(deps, req);
    if (route === 'poll') {
      requireServiceRole(req, deps.serviceRoleKey());
      return json(await poll(deps, now));
    }
    if (route === 'renew') {
      requireServiceRole(req, deps.serviceRoleKey());
      return json(await renew(deps, now));
    }
    if (route === 'retry') {
      requireServiceRole(req, deps.serviceRoleKey());
      return json(await retrySweep(deps.ctx, { now }));
    }
    if (route === 'reconcile') {
      requireServiceRole(req, deps.serviceRoleKey());
      return json(await reconcile(deps));
    }
    if (route === 'selection') {
      requireServiceRole(req, deps.serviceRoleKey());
      return json(await selectionRoute(deps, await readJson<Record<string, unknown>>(req)));
    }
    throw new HttpError(404, 'not_found', `unknown route "${route}"`);
  });
}

async function pushRoute(deps: CalendarSyncDeps, req: Request): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);

  if (isServiceCall(req, deps.serviceRoleKey())) {
    const type = body.type;
    if (type !== 'INSERT' && type !== 'UPDATE' && type !== 'DELETE') {
      throw new HttpError(400, 'invalid_payload', 'type must be INSERT, UPDATE or DELETE');
    }
    return json(await push(deps.ctx, body as unknown as PushChange));
  }

  const user = await deps.authenticate(req);
  const eventId = str(body.event_id);
  if (!eventId) throw new HttpError(400, 'event_id_required', 'event_id is required');
  return json(await push(deps.ctx, { type: 'UPDATE', record: { id: eventId, user_id: user.id } }));
}

async function syncRoute(deps: CalendarSyncDeps, req: Request): Promise<Response> {
  const user = await deps.authenticate(req);
  const account = await deps.ctx.store.getAccount(user.id);
  if (!account) throw new HttpError(404, 'google_not_connected', 'connect Google Calendar first');
  const synced = await syncAccount(deps.ctx, account, { watch: await deps.watch() });
  // `result` / `watching`: the primary calendar, as before; `calendars` has every calendar
  const primary = synced.calendars.find((c) => c.calendar_id === PRIMARY);
  return json({
    result: primary?.result ?? ('skipped' in synced.discovery ? synced.discovery : null),
    watching: primary?.watching ?? false,
    discovery: synced.discovery,
    calendars: synced.calendars,
  });
}

/** A calendar was selected (pull + watch) or deselected (stop the channel, make sure its events are gone). */
async function selectionRoute(deps: CalendarSyncDeps, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const userId = str(body.user_id);
  const calendarId = str(body.calendar_id);
  if (!userId || !calendarId) throw new HttpError(400, 'invalid_payload', 'user_id and calendar_id are required');
  const account = await deps.ctx.store.getAccount(userId);
  const cal = await deps.ctx.store.getCalendar(userId, calendarId);
  if (!account || !cal) return { ok: true, skipped: 'unknown_calendar' };
  if (!cal.selected) {
    await applyDeselected(deps.ctx, account, cal);
    return { ok: true, selected: false };
  }
  const result = await pull(deps.ctx, account, cal);
  const fresh = (await deps.ctx.store.getCalendar(userId, calendarId)) ?? cal;
  const watching = needsRenewal(fresh, deps.now?.() ?? Date.now())
    ? await ensureWatch(deps.ctx, account, fresh, await deps.watch()).catch((e) => {
      console.warn('ensureWatch failed', e);
      return false;
    })
    : true;
  return { ok: true, selected: true, result, watching };
}

async function webhook(deps: CalendarSyncDeps, req: Request): Promise<Response> {
  const channelId = req.headers.get('X-Goog-Channel-ID');
  const token = req.headers.get('X-Goog-Channel-Token') ?? '';
  const state = req.headers.get('X-Goog-Resource-State');
  if (!channelId) throw new HttpError(400, 'bad_request', 'not a Google notification');

  const calendar = await deps.ctx.store.getCalendarByChannel(channelId);
  if (!calendar) return json({ ok: false, reason: 'unknown_channel' }, 410);   // Google stops sending
  if (!timingSafeEqualStr(token, await deps.channelToken(channelId))) {
    throw new HttpError(401, 'invalid_channel_token', 'channel token mismatch');
  }
  if (state === 'sync') return json({ ok: true });   // channel handshake
  const account = await deps.ctx.store.getAccount(calendar.user_id);
  if (!account) return json({ ok: false, reason: 'unknown_channel' }, 410);
  const result = await pull(deps.ctx, account, calendar);   // only the calendar this channel watches
  return json({ ok: true, calendar_id: calendar.calendar_id, result });
}

export interface PollSummary {
  accounts: number;
  calendars: number;
  pulled: number;
  failed: number;
}

export async function poll(deps: CalendarSyncDeps, now: number): Promise<PollSummary> {
  const accounts = new Map((await deps.ctx.store.listAccounts()).map((a) => [a.user_id, a]));
  const due = (await deps.ctx.store.listAllCalendars()).filter((c) =>
    c.selected && accounts.get(c.user_id)?.sync_error !== 'invalid_grant' && accounts.has(c.user_id) &&
    (!c.last_synced_at || now - Date.parse(c.last_synced_at) >= POLL_STALE_MS)
  );
  let pulled = 0;
  let failed = 0;
  await mapLimit(due, 4, async (c) => {
    try {
      await pull(deps.ctx, accounts.get(c.user_id)!, c);
      pulled++;
    } catch (e) {
      failed++;
      console.error(`poll failed for ${c.user_id}/${c.calendar_id}`, e);
    }
  });
  return { accounts: accounts.size, calendars: due.length, pulled, failed };
}

export interface RenewSummary {
  accounts: number;
  renewed: number;
  skipped: number;
  failed: number;
}

/** Hourly: calendar discovery, channel renewal for every selected calendar, cleanup of deselected / removed ones. */
export async function renew(deps: CalendarSyncDeps, _now: number): Promise<RenewSummary> {
  const accounts = (await deps.ctx.store.listAccounts()).filter((a) => a.sync_error !== 'invalid_grant');
  const opts = await deps.watch();
  const out: RenewSummary = { accounts: accounts.length, renewed: 0, skipped: 0, failed: 0 };
  await mapLimit(accounts, 4, async (a: GoogleAccountRow) => {
    try {
      const res = await syncAccount(deps.ctx, a, { watch: opts, onlyNeverSynced: true });
      for (const c of res.calendars) {
        if (c.error) out.failed++;
        else if (c.watching) out.renewed++;
        else out.skipped++;
      }
    } catch (e) {
      out.failed++;
      console.error(`renew failed for ${a.user_id}`, e);
    }
  });
  return out;
}

export async function reconcile(deps: CalendarSyncDeps): Promise<{ accounts: number; calendars: number }> {
  const accounts = (await deps.ctx.store.listAccounts()).filter((a) => a.sync_error !== 'invalid_grant');
  let calendars = 0;
  await mapLimit(accounts, 4, async (a) => {
    try {
      calendars += await reconcileAccount(deps.ctx, a);
    } catch (e) {
      console.error(`reconcile failed for ${a.user_id}`, e);
    }
  });
  return { accounts: accounts.length, calendars };
}
