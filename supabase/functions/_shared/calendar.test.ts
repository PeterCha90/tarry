import { assert, assertEquals } from './testing.ts';
import { fromGoogle, sameFields, toGoogle, type EventRow } from './calendar-map.ts';
import {
  ensureWatch,
  type GoogleAccountRow,
  needsRenewal,
  pull,
  push,
  type SyncContext,
  type SyncStore,
} from './calendar-sync-core.ts';
import { type CalendarPort, type GoogleEvent, GoogleApiError } from './google.ts';

const U = 'user-1';

Deno.test('mapping: timed and all-day events roundtrip', () => {
  const timed = fromGoogle({
    id: 'g1', summary: '회의', start: { dateTime: '2026-12-06T09:00:00+09:00' }, end: { dateTime: '2026-12-06T10:00:00+09:00' },
  })!;
  assertEquals(timed.start_at, '2026-12-06T00:00:00.000Z');
  assertEquals(timed.all_day, false);

  const allDay = fromGoogle({ id: 'g2', summary: '휴가', start: { date: '2026-12-06' }, end: { date: '2026-12-08' } })!;
  assertEquals([allDay.all_day, allDay.start_at, allDay.end_at], [true, '2026-12-06T00:00:00.000Z', '2026-12-08T00:00:00.000Z']);

  const body = toGoogle({ id: 'tarry-1', ...allDay }) as { start: unknown; end: unknown; extendedProperties: unknown };
  assertEquals(body.start, { date: '2026-12-06' });
  assertEquals(body.end, { date: '2026-12-08' });
  assertEquals(body.extendedProperties, { private: { tarry_event_id: 'tarry-1' } });

  // inclusive/zero-length all-day from a client still becomes a valid one day event
  const oneDay = toGoogle({ id: 'x', ...allDay, end_at: allDay.start_at }) as { end: { date: string } };
  assertEquals(oneDay.end.date, '2026-12-07');

  assertEquals(fromGoogle({ id: 'g3', start: { dateTime: '2026-12-06T09:00:00Z' } })!.title, '(제목 없음)');
  assertEquals(fromGoogle({ id: 'g4' }), null);
  assert(sameFields(timed, { ...timed, description: '', start_at: '2026-12-06T09:00:00+09:00' }));
  assert(!sameFields(timed, { ...timed, title: 'x' }));
});

// --- fakes ----------------------------------------------------------------------------------

function fakeStore(initial: EventRow[] = [], account: Partial<GoogleAccountRow> = {}) {
  const events = new Map(initial.map((e) => [e.id, { ...e }]));
  const acct: GoogleAccountRow = {
    user_id: U, calendar_id: 'primary', refresh_token: 'enc', sync_token: null, channel_id: null,
    channel_resource_id: null, channel_expires_at: null, last_synced_at: null, sync_error: null, ...account,
  };
  let seq = 0;
  const store: SyncStore = {
    getAccount: () => Promise.resolve(acct),
    getAccountByChannel: () => Promise.resolve(acct),
    listAccounts: () => Promise.resolve([acct]),
    updateAccount: (_u, patch) => {
      Object.assign(acct, patch);
      return Promise.resolve();
    },
    getEventById: (_u, id) => Promise.resolve(events.get(id) ?? null),
    getEventByGoogleId: (_u, gid) => Promise.resolve([...events.values()].find((e) => e.google_event_id === gid) ?? null),
    listSyncedEventsFrom: () => Promise.resolve([...events.values()].filter((e) => e.google_event_id)),
    insertPulled: (_u, gid, f) => {
      const id = `new-${++seq}`;
      const ts = new Date(Date.now() + seq).toISOString();
      events.set(id, { id, user_id: U, google_event_id: gid, ...f, synced_at: ts, updated_at: ts });
      return Promise.resolve();
    },
    updatePulled: (id, gid, f) => {
      const ts = new Date(Date.now() + ++seq).toISOString();
      events.set(id, { ...events.get(id)!, google_event_id: gid, ...f, synced_at: ts, updated_at: ts });
      return Promise.resolve();
    },
    deleteEvent: (id) => {
      events.delete(id);
      return Promise.resolve();
    },
    linkGoogleId: (id, gid) => {
      events.get(id)!.google_event_id = gid;
      return Promise.resolve();
    },
    markPushed: (id, gid, readUpdatedAt) => {
      const e = events.get(id)!;
      e.google_event_id = gid;
      if (e.updated_at === readUpdatedAt) e.synced_at = e.updated_at;
      return Promise.resolve();
    },
  };
  return { store, events, acct };
}

function fakeCalendar(pages: Record<string, { items: GoogleEvent[]; next?: string; sync?: string }> = {}) {
  const calls: string[] = [];
  const remote = new Map<string, GoogleEvent>();
  const cal: CalendarPort = {
    listEvents: ({ syncToken, pageToken }) => {
      calls.push(`list:${syncToken ?? ''}:${pageToken ?? ''}`);
      const key = pageToken ?? syncToken ?? 'full';
      if (syncToken === 'expired') return Promise.reject(new GoogleApiError(410, 'fullSyncRequired'));
      const p = pages[key];
      if (!p) return Promise.resolve({ items: [], nextSyncToken: 'tok-empty' });
      return Promise.resolve({ items: p.items, nextPageToken: p.next, nextSyncToken: p.sync });
    },
    findByTarryId: (id) => Promise.resolve([...remote.values()].find((e) => e.extendedProperties?.private?.tarry_event_id === id) ?? null),
    getEvent: (id) => Promise.resolve(remote.get(id) ?? null),
    insertEvent: (body) => {
      calls.push('insert');
      const ev = { id: `g-${remote.size + 1}`, ...body } as unknown as GoogleEvent;
      remote.set(ev.id, ev);
      return Promise.resolve(ev);
    },
    patchEvent: (id, body) => {
      calls.push('patch');
      const ev = { ...remote.get(id)!, ...body } as GoogleEvent;
      remote.set(id, ev);
      return Promise.resolve(ev);
    },
    deleteEvent: (id) => {
      calls.push(`delete:${id}`);
      remote.delete(id);
      return Promise.resolve();
    },
    watch: (p) => {
      calls.push(`watch:${p.channelId}`);
      return Promise.resolve({ resourceId: 'res-1', expiresAtMs: 2_000_000_000_000 });
    },
    stopChannel: (id) => {
      calls.push(`stop:${id}`);
      return Promise.resolve();
    },
  };
  return { cal, calls, remote };
}

const ctxOf = (store: SyncStore, cal: CalendarPort): SyncContext => ({ store, calendarFor: () => Promise.resolve(cal) });

const row = (o: Partial<EventRow> = {}): EventRow => ({
  id: 'e1', user_id: U, google_event_id: null, title: 'A', description: null, location: null, all_day: false,
  start_at: '2026-12-06T00:00:00.000Z', end_at: '2026-12-06T01:00:00.000Z',
  synced_at: null, updated_at: '2026-12-05T00:00:00.000Z', ...o,
});

const gev = (id: string, o: Partial<GoogleEvent> = {}): GoogleEvent => ({
  id, summary: 'G', start: { dateTime: '2026-12-07T00:00:00Z' }, end: { dateTime: '2026-12-07T01:00:00Z' },
  updated: '2026-12-05T12:00:00Z', ...o,
});

Deno.test('pull: full sync inserts, paginates, stores syncToken, drops vanished rows', async () => {
  const gone = row({ id: 'old', google_event_id: 'g-old', start_at: '2026-12-09T00:00:00.000Z', synced_at: 'x' });
  const { store, events, acct } = fakeStore([gone]);
  const { cal } = fakeCalendar({
    full: { items: [gev('g1')], next: 'p2' },
    p2: { items: [gev('g2', { status: 'cancelled' }), gev('g3', { start: { date: '2026-12-08' }, end: { date: '2026-12-09' } })], sync: 'tok-1' },
  });
  const res = await pull(ctxOf(store, cal), acct, );
  assertEquals((res as { inserted: number }).inserted, 2);
  assertEquals((res as { deleted: number }).deleted, 1);
  assertEquals(acct.sync_token, 'tok-1');
  assert(acct.last_synced_at);
  assertEquals([...events.values()].map((e) => e.google_event_id).sort(), ['g1', 'g3']);
});

Deno.test('pull: incremental applies updates/deletes; unchanged events cause no write; 410 triggers full resync', async () => {
  const mine = row({ id: 'e1', google_event_id: 'g1', title: 'G', start_at: '2026-12-07T00:00:00.000Z', end_at: '2026-12-07T01:00:00.000Z', synced_at: '2026-12-05T00:00:00.000Z', updated_at: '2026-12-05T00:00:00.000Z' });
  const { store, events, acct } = fakeStore([mine], { sync_token: 'tok-0' });
  const { cal } = fakeCalendar({
    'tok-0': { items: [gev('g1'), gev('g9', { summary: 'new' })], sync: 'tok-1' },
  });
  const r = await pull(ctxOf(store, cal), acct) as { inserted: number; updated: number };
  assertEquals([r.inserted, r.updated], [1, 0]);   // g1 identical -> untouched
  assertEquals(acct.sync_token, 'tok-1');

  const e2 = fakeStore([], { sync_token: 'expired' });
  const c2 = fakeCalendar({ full: { items: [gev('gx')], sync: 'tok-fresh' } });
  const r2 = await pull(ctxOf(e2.store, c2.cal), e2.acct) as { full: boolean };
  assertEquals(r2.full, true);
  assertEquals(e2.acct.sync_token, 'tok-fresh');
  assertEquals(e2.events.size, 1);
  assert(events.size === 2);
});

Deno.test('pull: Tarry-created event echoed by Google is linked, not duplicated; pending local edit wins', async () => {
  const local = row({ id: 'e1', google_event_id: null, synced_at: null, updated_at: '2026-12-05T10:00:00.000Z' });
  const { store, events, acct } = fakeStore([local]);
  const echo = gev('g-77', { summary: 'older title', updated: '2026-12-05T09:00:00Z', extendedProperties: { private: { tarry_event_id: 'e1' } } });
  const { cal } = fakeCalendar({ full: { items: [echo], sync: 't' } });
  await pull(ctxOf(store, cal), acct);
  assertEquals(events.size, 1);
  assertEquals(events.get('e1')!.google_event_id, 'g-77');
  assertEquals(events.get('e1')!.title, 'A');   // local edit kept
  // our own event whose row was deleted: not resurrected
  const e2 = fakeStore([]);
  await pull(ctxOf(e2.store, fakeCalendar({ full: { items: [echo], sync: 't' } }).cal), e2.acct);
  assertEquals(e2.events.size, 0);
});

Deno.test('pull: invalid_grant marks the account and stops', async () => {
  const { store, acct } = fakeStore();
  const ctx: SyncContext = { store, calendarFor: () => Promise.reject(new GoogleApiError(400, 'invalid_grant')) };
  assertEquals(await pull(ctx, acct), { skipped: 'invalid_grant' });
  assertEquals(acct.sync_error, 'invalid_grant');
  assertEquals(await pull(ctx, acct), { skipped: 'invalid_grant' });
});

Deno.test('push: create, update only when different, delete, echo and missing account are skipped', async () => {
  const { store, events } = fakeStore([row()]);
  const { cal, calls, remote } = fakeCalendar();
  const ctx = ctxOf(store, cal);

  const created = await push(ctx, { type: 'INSERT', record: { id: 'e1', user_id: U } });
  assertEquals(created.action, 'created');
  const gid = events.get('e1')!.google_event_id!;
  assertEquals(remote.get(gid)!.extendedProperties, { private: { tarry_event_id: 'e1' } });

  // same content again: nothing sent
  assertEquals((await push(ctx, { type: 'UPDATE', record: { id: 'e1', user_id: U } })).action, 'skipped');   // synced_at == updated_at now
  events.get('e1')!.updated_at = '2026-12-05T11:00:00.000Z';   // user edit, same content
  assertEquals((await push(ctx, { type: 'UPDATE', record: { id: 'e1', user_id: U } })).action, 'unchanged');
  events.get('e1')!.title = 'Renamed';
  events.get('e1')!.updated_at = '2026-12-05T12:00:00.000Z';
  assertEquals((await push(ctx, { type: 'UPDATE', record: { id: 'e1', user_id: U } })).action, 'updated');
  assertEquals(calls.filter((c) => c === 'patch').length, 1);

  // a racing duplicate INSERT push reuses the Google event instead of creating a second one
  events.get('e1')!.google_event_id = null;
  events.get('e1')!.synced_at = null;
  assertEquals((await push(ctx, { type: 'INSERT', record: { id: 'e1', user_id: U } })).action, 'unchanged');
  assertEquals(calls.filter((c) => c === 'insert').length, 1);

  const del = await push(ctx, { type: 'DELETE', old_record: { id: 'e1', user_id: U, google_event_id: gid } });
  assertEquals(del.action, 'deleted');
  assertEquals((await push(ctx, { type: 'DELETE', old_record: { id: 'e2', user_id: U, google_event_id: null } })).action, 'skipped');

  const noAcct = { ...store, getAccount: () => Promise.resolve(null) } as SyncStore;
  assertEquals(await push(ctxOf(noAcct, cal), { type: 'INSERT', record: { id: 'e1', user_id: U } }), { action: 'skipped', reason: 'no_google_account' });
});

Deno.test('push channels: https only, replaces the old channel, renewal window', async () => {
  const { store, acct } = fakeStore([], { channel_id: 'old', channel_resource_id: 'old-res' });
  const { cal, calls } = fakeCalendar();
  const ctx = ctxOf(store, cal);
  const opts = { address: 'http://kong:8000/functions/v1/calendar-sync/webhook', channelToken: (c: string) => Promise.resolve(`tok-${c}`) };
  assertEquals(await ensureWatch(ctx, acct, opts), false);   // local: no watch
  assertEquals(await ensureWatch(ctx, acct, { ...opts, address: 'https://x.supabase.co/functions/v1/calendar-sync/webhook', newChannelId: () => 'new' }), true);
  assertEquals(calls, ['watch:new', 'stop:old']);
  assertEquals([acct.channel_id, acct.channel_resource_id], ['new', 'res-1']);

  const now = Date.parse('2026-12-05T00:00:00Z');
  assert(needsRenewal({ ...acct, channel_id: null }, now));
  assert(needsRenewal({ ...acct, channel_expires_at: '2026-12-06T00:00:00Z' }, now));
  assert(!needsRenewal({ ...acct, channel_expires_at: '2026-12-10T00:00:00Z' }, now));
});
