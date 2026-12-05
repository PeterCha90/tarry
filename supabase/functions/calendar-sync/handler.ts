import type { Authenticate } from '../_shared/auth.ts';
import { requireServiceRole } from '../_shared/auth.ts';
import { timingSafeEqualStr } from '../_shared/crypto.ts';
import { HttpError, json, readJson, requireMethod, str, subpath, withErrors } from '../_shared/http.ts';
import {
  ensureWatch,
  type GoogleAccountRow,
  needsRenewal,
  pull,
  push,
  type PushChange,
  type SyncContext,
  type WatchOptions,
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
 *   POST webhook  Google        X-Goog-* headers (channel token verified)       Google -> Tarry (incremental)
 *   POST sync     user JWT      pull now (+ make sure a push channel exists)
 *   POST poll     service role  fallback: pull every account not synced recently
 *   POST renew    service role  replace push channels that expire soon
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
    throw new HttpError(404, 'not_found', `unknown route "${route}"`);
  });
}

async function pushRoute(deps: CalendarSyncDeps, req: Request): Promise<Response> {
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const body = await readJson<Record<string, unknown>>(req);

  if (bearer && timingSafeEqualStr(bearer, deps.serviceRoleKey())) {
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
  const result = await pull(deps.ctx, account);
  let watching = false;
  const fresh = await deps.ctx.store.getAccount(user.id);
  if (fresh && needsRenewal(fresh, deps.now?.() ?? Date.now())) {
    watching = await ensureWatch(deps.ctx, fresh, await deps.watch()).catch((e) => {
      console.warn('ensureWatch failed', e);
      return false;
    });
  }
  return json({ result, watching });
}

async function webhook(deps: CalendarSyncDeps, req: Request): Promise<Response> {
  const channelId = req.headers.get('X-Goog-Channel-ID');
  const token = req.headers.get('X-Goog-Channel-Token') ?? '';
  const state = req.headers.get('X-Goog-Resource-State');
  if (!channelId) throw new HttpError(400, 'bad_request', 'not a Google notification');

  const account = await deps.ctx.store.getAccountByChannel(channelId);
  if (!account) return json({ ok: false, reason: 'unknown_channel' }, 410);   // Google stops sending
  if (!timingSafeEqualStr(token, await deps.channelToken(channelId))) {
    throw new HttpError(401, 'invalid_channel_token', 'channel token mismatch');
  }
  if (state === 'sync') return json({ ok: true });   // channel handshake
  const result = await pull(deps.ctx, account);
  return json({ ok: true, result });
}

export interface PollSummary {
  accounts: number;
  pulled: number;
  failed: number;
}

export async function poll(deps: CalendarSyncDeps, now: number): Promise<PollSummary> {
  const accounts = await deps.ctx.store.listAccounts();
  const due = accounts.filter((a) =>
    a.sync_error !== 'invalid_grant' && (!a.last_synced_at || now - Date.parse(a.last_synced_at) >= POLL_STALE_MS)
  );
  let pulled = 0;
  let failed = 0;
  await mapLimit(due, 4, async (a: GoogleAccountRow) => {
    try {
      await pull(deps.ctx, a);
      pulled++;
    } catch (e) {
      failed++;
      console.error(`poll failed for ${a.user_id}`, e);
    }
  });
  return { accounts: accounts.length, pulled, failed };
}

export interface RenewSummary {
  renewed: number;
  skipped: number;
  failed: number;
}

export async function renew(deps: CalendarSyncDeps, now: number): Promise<RenewSummary> {
  const accounts = (await deps.ctx.store.listAccounts()).filter((a) => needsRenewal(a, now));
  const opts = await deps.watch();
  const out: RenewSummary = { renewed: 0, skipped: 0, failed: 0 };
  await mapLimit(accounts, 4, async (a: GoogleAccountRow) => {
    try {
      if (await ensureWatch(deps.ctx, a, opts)) out.renewed++;
      else out.skipped++;
    } catch (e) {
      out.failed++;
      console.error(`renew failed for ${a.user_id}`, e);
    }
  });
  return out;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
  }));
}
