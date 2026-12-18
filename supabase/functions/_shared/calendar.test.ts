import { assert, assertEquals, authAs, req } from './testing.ts';
import { createHandler as calendarHandler } from '../calendar-sync/handler.ts';
import { fromGoogle, sameFields, toGoogle, type EventRow } from './calendar-map.ts';
import {
  type CalendarPatch,
  type CalendarRow,
  createAccessTokenSource,
  discoverCalendars,
  ensureWatch,
  type GoogleAccountRow,
  needsPush,
  needsRenewal,
  pull,
  push,
  reconcileAccount,
  retrySweep,
  syncAccount,
  type SyncContext,
  type SyncStore,
  type Tombstone,
} from './calendar-sync-core.ts';
import { type CalendarListItem, type CalendarPort, type GoogleEvent, GoogleApiError } from './google.ts';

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

const calRow = (calendar_id: string, o: Partial<CalendarRow> = {}): CalendarRow => ({
  user_id: U, calendar_id, summary: '', color: null, access_role: 'owner', is_primary: calendar_id === 'primary',
  selected: true, sync_token: null, channel_id: null, channel_resource_id: null, channel_expires_at: null,
  last_synced_at: null, sync_error: null, ...o,
});

function fakeStore(initial: EventRow[] = [], calendarPatch: Partial<CalendarRow> = {}, extraCalendars: CalendarRow[] = []) {
  const events = new Map(initial.map((e) => [e.id, { ...e }]));
  const acct: GoogleAccountRow = { user_id: U, refresh_token: 'enc', granted_scopes: null, sync_error: null };
  const calendars = new Map<string, CalendarRow>();
  for (const c of [calRow('primary', calendarPatch), ...extraCalendars]) calendars.set(c.calendar_id, c);
  const tombstones: Tombstone[] = [];
  const log: string[] = [];
  let seq = 0;
  const store: SyncStore = {
    getAccount: () => Promise.resolve(acct),
    listAccounts: () => Promise.resolve([acct]),
    updateAccount: (_u, patch) => {
      Object.assign(acct, patch);
      return Promise.resolve();
    },
    getCalendar: (_u, id) => Promise.resolve(calendars.get(id) ?? null),
    getCalendarByChannel: (ch) => Promise.resolve([...calendars.values()].find((c) => c.channel_id === ch) ?? null),
    listCalendars: () => Promise.resolve([...calendars.values()]),
    listAllCalendars: () => Promise.resolve([...calendars.values()]),
    insertCalendar: (row) => {
      calendars.set(row.calendar_id, { ...row });
      return Promise.resolve();
    },
    updateCalendar: (_u, id, patch: CalendarPatch) => {
      Object.assign(calendars.get(id)!, patch);
      return Promise.resolve();
    },
    deleteCalendar: (_u, id) => {
      calendars.delete(id);
      return Promise.resolve();
    },
    deleteCalendarEvents: (_u, id) => {
      log.push(`local-delete:${id}`);
      // same rule as the SQL function delete_calendar_events_local: the primary calendar keeps Tarry-only rows
      for (const [k, e] of events) if (e.calendar_id === id && (id !== 'primary' || e.google_event_id)) events.delete(k);
      return Promise.resolve();
    },
    getEventById: (_u, id) => Promise.resolve(events.get(id) ?? null),
    getEventByGoogleId: (_u, cid, gid) =>
      Promise.resolve([...events.values()].find((e) => e.calendar_id === cid && e.google_event_id === gid) ?? null),
    listSyncedEventsFrom: (_u, cid) =>
      Promise.resolve([...events.values()].filter((e) => e.calendar_id === cid && e.google_event_id)),
    insertPulled: (_u, cid, gid, f) => {
      const id = `new-${++seq}`;
      const ts = new Date(Date.now() + seq).toISOString();
      events.set(id, { id, user_id: U, calendar_id: cid, google_event_id: gid, ...f, synced_at: ts, updated_at: ts });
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
    // same selection as the SQL function calendar_events_needing_push
    listUnpushed: (olderThan, limit) =>
      Promise.resolve([...events.values()].filter((e) => {
        const c = calendars.get(e.calendar_id);
        return c && c.selected && (c.access_role === 'owner' || c.access_role === 'writer') &&
          (e.synced_at === null || e.synced_at < e.updated_at) && e.updated_at < olderThan;
      }).slice(0, limit)),
    listTombstones: (olderThan, limit) => Promise.resolve(tombstones.filter((t) => t.created_at < olderThan).slice(0, limit)),
    listTombstoneIds: (_u, cid) => Promise.resolve(tombstones.filter((t) => t.calendar_id === cid).map((t) => t.google_event_id)),
    deleteTombstone: (_u, cid, gid) => {
      const i = tombstones.findIndex((t) => t.calendar_id === cid && t.google_event_id === gid);
      if (i >= 0) tombstones.splice(i, 1);
      return Promise.resolve();
    },
  };
  return { store, events, acct, calendars, tombstones, log, cal: calendars.get('primary')! };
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

const ctxOf = (store: SyncStore, cal: CalendarPort, list: CalendarListItem[] = []): SyncContext => ({
  store,
  calendarFor: () => Promise.resolve(cal),
  calendarListFor: () => Promise.resolve({ listCalendars: () => Promise.resolve(list) }),
});

const row = (o: Partial<EventRow> = {}): EventRow => ({
  id: 'e1', user_id: U, calendar_id: 'primary', google_event_id: null, title: 'A', description: null, location: null, all_day: false,
  start_at: '2026-12-06T00:00:00.000Z', end_at: '2026-12-06T01:00:00.000Z',
  synced_at: null, updated_at: '2026-12-05T00:00:00.000Z', ...o,
});

const gev = (id: string, o: Partial<GoogleEvent> = {}): GoogleEvent => ({
  id, summary: 'G', start: { dateTime: '2026-12-07T00:00:00Z' }, end: { dateTime: '2026-12-07T01:00:00Z' },
  updated: '2026-12-05T12:00:00Z', ...o,
});

Deno.test('pull: full sync inserts, paginates, stores syncToken, drops vanished rows', async () => {
  const gone = row({ id: 'old', google_event_id: 'g-old', start_at: '2026-12-09T00:00:00.000Z', synced_at: 'x' });
  const { store, events, acct, cal: pcal } = fakeStore([gone]);
  const { cal } = fakeCalendar({
    full: { items: [gev('g1')], next: 'p2' },
    p2: { items: [gev('g2', { status: 'cancelled' }), gev('g3', { start: { date: '2026-12-08' }, end: { date: '2026-12-09' } })], sync: 'tok-1' },
  });
  const res = await pull(ctxOf(store, cal), acct, pcal);
  assertEquals((res as { inserted: number }).inserted, 2);
  assertEquals((res as { deleted: number }).deleted, 1);
  assertEquals(pcal.sync_token, 'tok-1');
  assert(pcal.last_synced_at);
  assertEquals([...events.values()].map((e) => e.google_event_id).sort(), ['g1', 'g3']);
});

Deno.test('pull: incremental applies updates/deletes; unchanged events cause no write; 410 triggers full resync', async () => {
  const mine = row({ id: 'e1', google_event_id: 'g1', title: 'G', start_at: '2026-12-07T00:00:00.000Z', end_at: '2026-12-07T01:00:00.000Z', synced_at: '2026-12-05T00:00:00.000Z', updated_at: '2026-12-05T00:00:00.000Z' });
  const { store, events, acct, cal: pcal } = fakeStore([mine], { sync_token: 'tok-0' });
  const { cal } = fakeCalendar({
    'tok-0': { items: [gev('g1'), gev('g9', { summary: 'new' })], sync: 'tok-1' },
  });
  const r = await pull(ctxOf(store, cal), acct, pcal) as { inserted: number; updated: number };
  assertEquals([r.inserted, r.updated], [1, 0]);   // g1 identical -> untouched
  assertEquals(pcal.sync_token, 'tok-1');

  const e2 = fakeStore([], { sync_token: 'expired' });
  const c2 = fakeCalendar({ full: { items: [gev('gx')], sync: 'tok-fresh' } });
  const r2 = await pull(ctxOf(e2.store, c2.cal), e2.acct, e2.cal) as { full: boolean };
  assertEquals(r2.full, true);
  assertEquals(e2.cal.sync_token, 'tok-fresh');
  assertEquals(e2.events.size, 1);
  assert(events.size === 2);
});

Deno.test('pull: Tarry-created event echoed by Google is linked, not duplicated; pending local edit wins', async () => {
  const local = row({ id: 'e1', google_event_id: null, synced_at: null, updated_at: '2026-12-05T10:00:00.000Z' });
  const { store, events, acct, cal: pcal } = fakeStore([local]);
  const echo = gev('g-77', { summary: 'older title', updated: '2026-12-05T09:00:00Z', extendedProperties: { private: { tarry_event_id: 'e1' } } });
  const { cal } = fakeCalendar({ full: { items: [echo], sync: 't' } });
  await pull(ctxOf(store, cal), acct, pcal);
  assertEquals(events.size, 1);
  assertEquals(events.get('e1')!.google_event_id, 'g-77');
  assertEquals(events.get('e1')!.title, 'A');   // local edit kept
  // our own event whose row was deleted: not resurrected
  const e2 = fakeStore([], { last_synced_at: '2026-12-01T00:00:00.000Z' });
  await pull(ctxOf(e2.store, fakeCalendar({ full: { items: [echo], sync: 't' } }).cal), e2.acct, e2.cal);
  assertEquals(e2.events.size, 0);
  // ... unless this is the first pull since the calendar was switched on: the row went with the calendar
  const e3 = fakeStore([]);
  await pull(ctxOf(e3.store, fakeCalendar({ full: { items: [echo], sync: 't' } }).cal), e3.acct, e3.cal);
  assertEquals([...e3.events.values()].map((e) => e.google_event_id), ['g-77']);
  // ... and even then not while its delete is still on the way to Google
  const e4 = fakeStore([]);
  e4.tombstones.push({ user_id: U, calendar_id: 'primary', google_event_id: 'g-77', created_at: '2026-12-05T00:00:00.000Z' });
  await pull(ctxOf(e4.store, fakeCalendar({ full: { items: [echo], sync: 't' } }).cal), e4.acct, e4.cal);
  assertEquals(e4.events.size, 0);
});

Deno.test('primary calendar off: Google events leave, Tarry-only events stay unpushed; on again: both directions catch up', async () => {
  const fromGoogleRow = row({ id: 'g-row', google_event_id: 'gp', synced_at: 'x' });
  const made = row({ id: 'made', google_event_id: 'gm', synced_at: 'x' });   // made in Tarry, already in Google
  const local = row({ id: 'local', google_event_id: null, synced_at: null, updated_at: '2026-12-05T00:00:00.000Z' });
  const t = fakeStore([fromGoogleRow, made, local], { selected: false, sync_token: 'tok', channel_id: 'ch-p', channel_resource_id: 'res-p' });
  const off = fakeCalendar();
  await syncAccount(multiCtx(t.store, { primary: off }, [li('x', { primary: true })]), t.acct);
  assertEquals([...t.events.keys()], ['local']);              // what only Tarry has is kept
  assertEquals(off.calls, ['stop:ch-p']);                     // nothing is deleted in Google
  assertEquals([t.cal.selected, t.cal.sync_token, t.cal.channel_id], [false, null, null]);   // discovery keeps the choice

  // while off: edits are not pushed, neither right away nor by the retry sweep
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  assertEquals(await push(multiCtx(t.store, { primary: off }), { type: 'UPDATE', record: { id: 'local', user_id: U } }),
    { action: 'skipped', reason: 'calendar_deselected' });
  assertEquals((await retrySweep(multiCtx(t.store, { primary: off }), { now })).pushed, 0);
  await syncAccount(multiCtx(t.store, { primary: off }, [li('x', { primary: true })]), t.acct);
  assertEquals([...t.events.keys()], ['local']);              // a later sync does not take it either

  // on again (the DB trigger cleared the sync position): Google's events return, Tarry-made ones included
  t.cal.selected = true;
  t.cal.last_synced_at = null;
  const on = fakeCalendar({
    full: { items: [gev('gp'), gev('gm', { extendedProperties: { private: { tarry_event_id: 'made' } } })], sync: 'again' },
  });
  const r = await pull(multiCtx(t.store, { primary: on }), t.acct, t.cal) as { full: boolean; inserted: number };
  assertEquals([r.full, r.inserted], [true, 2]);
  assert(t.events.has('local'));
  // ... and the event made while it was off goes up
  assertEquals((await retrySweep(multiCtx(t.store, { primary: on }), { now })).pushed, 1);
  assert(t.events.get('local')!.google_event_id);
  assertEquals(on.calls.filter((c) => c === 'insert').length, 1);
});

Deno.test('pull: invalid_grant marks the account and stops', async () => {
  const { store, acct, cal: pcal } = fakeStore();
  const ctx: SyncContext = { ...ctxOf(store, fakeCalendar().cal), calendarFor: () => Promise.reject(new GoogleApiError(400, 'invalid_grant')) };
  assertEquals(await pull(ctx, acct, pcal), { skipped: 'invalid_grant' });
  assertEquals(acct.sync_error, 'invalid_grant');
  assertEquals(await pull(ctx, acct, pcal), { skipped: 'invalid_grant' });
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
  const { store, acct, cal: pcal } = fakeStore([], { channel_id: 'old', channel_resource_id: 'old-res' });
  const { cal, calls } = fakeCalendar();
  const ctx = ctxOf(store, cal);
  const opts = { address: 'http://kong:8000/functions/v1/calendar-sync/webhook', channelToken: (c: string) => Promise.resolve(`tok-${c}`) };
  assertEquals(await ensureWatch(ctx, acct, pcal, opts), false);   // local: no watch
  assertEquals(await ensureWatch(ctx, acct, pcal, { ...opts, address: 'https://x.supabase.co/functions/v1/calendar-sync/webhook', newChannelId: () => 'new' }), true);
  assertEquals(calls, ['watch:new', 'stop:old']);
  assertEquals([pcal.channel_id, pcal.channel_resource_id], ['new', 'res-1']);

  const now = Date.parse('2026-12-05T00:00:00Z');
  assert(needsRenewal({ ...pcal, channel_id: null }, now));
  assert(needsRenewal({ ...pcal, channel_expires_at: '2026-12-06T00:00:00Z' }, now));
  assert(!needsRenewal({ ...pcal, channel_expires_at: '2026-12-10T00:00:00Z' }, now));
});

// --- multi calendar -----------------------------------------------------------------------------

type Fake = ReturnType<typeof fakeCalendar>;
/** context whose calendar clients are per calendar id; `list` is what calendarList returns (or a failure) */
function multiCtx(store: SyncStore, cals: Record<string, Fake>, list: CalendarListItem[] | Error = []): SyncContext {
  return {
    store,
    calendarFor: (_a, id) => Promise.resolve(cals[id].cal),
    calendarListFor: () => Promise.resolve({ listCalendars: () => list instanceof Error ? Promise.reject(list) : Promise.resolve(list) }),
  };
}

const li = (id: string, o: Partial<CalendarListItem> = {}): CalendarListItem => ({ id, accessRole: 'owner', ...o });

Deno.test('discovery: upserts calendars, selected defaults to Google flag, user choice kept, freeBusy skipped, vanished removed', async () => {
  const stale = row({ id: 'w-old', calendar_id: 'gone@group', google_event_id: 'gx', synced_at: 'x' });
  const kept = calRow('kept@group', { selected: false, summary: 'old name', access_role: 'reader' });
  const gone = calRow('gone@group', { channel_id: 'ch-gone', channel_resource_id: 'res-gone' });
  const t = fakeStore([stale], {}, [kept, gone]);
  const fakes: Record<string, Fake> = { primary: fakeCalendar(), 'gone@group': fakeCalendar() };
  const ctx = multiCtx(t.store, fakes, [
    li('me@gmail.com', { primary: true, summary: 'me@gmail.com', summaryOverride: '나', backgroundColor: '#9FE1E7' }),
    li('work@group', { accessRole: 'writer', summary: 'Work', selected: true, backgroundColor: '#16a765' }),
    li('team@group', { accessRole: 'reader', summary: 'Team' }),   // Google omits selected when false
    li('kept@group', { accessRole: 'writer', summary: 'Kept', selected: true }),   // user turned it off in Tarry
    li('busy@group', { accessRole: 'freeBusyReader' }),
    li('deleted@group', { deleted: true }),
  ]);
  const res = await discoverCalendars(ctx, t.acct) as { added: number; updated: number; removed: number; listed: boolean };
  assertEquals([res.listed, res.added, res.updated, res.removed], [true, 2, 2, 1]);
  assertEquals([...t.calendars.keys()].sort(), ['kept@group', 'primary', 'team@group', 'work@group']);
  const c = (id: string) => t.calendars.get(id)!;
  assertEquals([c('primary').summary, c('primary').color, c('primary').is_primary, c('primary').selected], ['나', '#9fe1e7', true, true]);
  assertEquals([c('work@group').selected, c('work@group').access_role, c('work@group').color], [true, 'writer', '#16a765']);
  assertEquals(c('team@group').selected, false);   // Google's own flag
  assertEquals([c('kept@group').selected, c('kept@group').summary, c('kept@group').access_role], [false, 'Kept', 'writer']);
  assertEquals(t.events.size, 0);   // events of the vanished calendar went with it
  assertEquals(t.log, ['local-delete:gone@group']);
  assertEquals(fakes['gone@group'].calls, ['stop:ch-gone']);
  assertEquals(fakes['gone@group'].calls.filter((x) => x.startsWith('delete:')), []);
});

Deno.test('discovery: calendarList 403 keeps the primary calendar without marking the account broken; invalid_grant does', async () => {
  const t = fakeStore();
  t.calendars.clear();
  const ctx = multiCtx(t.store, { primary: fakeCalendar({ full: { items: [gev('g1')], sync: 'tok' } }) }, new GoogleApiError(403, 'insufficientPermissions'));
  const out = await syncAccount(ctx, t.acct);
  assertEquals((out.discovery as { listed: boolean }).listed, false);
  assertEquals([...t.calendars.keys()], ['primary']);
  assertEquals(t.calendars.get('primary')!.access_role, 'owner');
  assertEquals(t.acct.sync_error, null);
  assertEquals(t.calendars.get('primary')!.sync_token, 'tok');   // and the primary calendar was still pulled

  const bad = multiCtx(t.store, {}, new GoogleApiError(400, 'invalid_grant'));
  assertEquals(await discoverCalendars(bad, t.acct), { skipped: 'invalid_grant' });
  assertEquals(t.acct.sync_error, 'invalid_grant');
});

Deno.test('pull: every selected calendar has its own sync token and its events are tagged with it', async () => {
  const t = fakeStore([], { sync_token: 'tok-p' }, [calRow('work@group', { sync_token: 'tok-w' }), calRow('off@group', { selected: false })]);
  const fakes = {
    primary: fakeCalendar({ 'tok-p': { items: [gev('gp')], sync: 'tok-p2' } }),
    'work@group': fakeCalendar({ 'tok-w': { items: [gev('gw', { summary: 'W' })], sync: 'tok-w2' } }),
    'off@group': fakeCalendar(),
  };
  const out = await syncAccount(multiCtx(t.store, fakes, [li('x', { primary: true }), li('work@group'), li('off@group')]), t.acct);
  assertEquals(out.calendars.map((c) => c.calendar_id), ['primary', 'work@group', 'off@group']);
  assertEquals([...t.events.values()].map((e) => [e.calendar_id, e.google_event_id]).sort(), [['primary', 'gp'], ['work@group', 'gw']]);
  assertEquals([t.calendars.get('primary')!.sync_token, t.calendars.get('work@group')!.sync_token], ['tok-p2', 'tok-w2']);
  assertEquals(fakes['off@group'].calls.filter((c) => c.startsWith('list')), []);
  assertEquals(fakes.primary.calls, ['list:tok-p:']);   // each calendar only asked for its own changes

  // 410 on one calendar only restarts that calendar
  const t2 = fakeStore([], { sync_token: 'tok-p' }, [calRow('work@group', { sync_token: 'expired' })]);
  const f2 = {
    primary: fakeCalendar({ 'tok-p': { items: [], sync: 'a' } }),
    'work@group': fakeCalendar({ full: { items: [gev('gw')], sync: 'fresh' } }),
  };
  await syncAccount(multiCtx(t2.store, f2, [li('x', { primary: true }), li('work@group')]), t2.acct);
  assertEquals([t2.calendars.get('primary')!.sync_token, t2.calendars.get('work@group')!.sync_token], ['a', 'fresh']);

  // one failing calendar does not stop the others
  const t3 = fakeStore([], {}, [calRow('work@group')]);
  const f3 = { primary: fakeCalendar({ full: { items: [gev('gp')], sync: 'p' } }), 'work@group': fakeCalendar() };
  f3['work@group'].cal.listEvents = () => Promise.reject(new GoogleApiError(500, 'backendError'));
  const o3 = await syncAccount(multiCtx(t3.store, f3, [li('x', { primary: true }), li('work@group')]), t3.acct);
  assertEquals(o3.calendars.map((c) => !!c.error), [false, true]);
  assertEquals(t3.calendars.get('work@group')!.sync_error, 'google_500');
  assertEquals(t3.calendars.get('primary')!.sync_token, 'p');
});

Deno.test('deselect: events are deleted locally, never in Google; channel stopped; no pull; reselect = full pull', async () => {
  const mine = row({ id: 'w1', calendar_id: 'work@group', google_event_id: 'gw', synced_at: 'x' });
  const t = fakeStore([mine], {}, [calRow('work@group', { selected: false, sync_token: 'tok', channel_id: 'ch-w', channel_resource_id: 'res-w' })]);
  const fakes = { primary: fakeCalendar({ full: { items: [], sync: 'p' } }), 'work@group': fakeCalendar() };
  await syncAccount(multiCtx(t.store, fakes, [li('x', { primary: true }), li('work@group')]), t.acct);
  assertEquals(t.events.size, 0);
  assertEquals(t.log, ['local-delete:work@group']);
  assertEquals(fakes['work@group'].calls, ['stop:ch-w']);   // no delete:* call reaches Google
  const w = t.calendars.get('work@group')!;
  assertEquals([w.sync_token, w.channel_id, w.selected], [null, null, false]);
  assertEquals(t.tombstones.length, 0);

  // reselected (the DB trigger cleared the token): everything is pulled again from scratch
  w.selected = true;
  const fresh = fakeCalendar({ full: { items: [gev('gw')], sync: 'again' } });
  const r = await pull(multiCtx(t.store, { 'work@group': fresh }), t.acct, w) as { full: boolean; inserted: number };
  assertEquals([r.full, r.inserted], [true, 1]);
  assertEquals(w.sync_token, 'again');
});

Deno.test('push: goes to the row calendar; reader / deselected / missing calendars are skipped without error', async () => {
  const t = fakeStore([
    row({ id: 'e-p' }),
    row({ id: 'e-w', calendar_id: 'work@group' }),
    row({ id: 'e-r', calendar_id: 'team@group' }),
    row({ id: 'e-m', calendar_id: 'nope@group' }),
  ], {}, [calRow('work@group', { access_role: 'writer' }), calRow('team@group', { access_role: 'reader' })]);
  const fakes = { primary: fakeCalendar(), 'work@group': fakeCalendar(), 'team@group': fakeCalendar() };
  const ctx = multiCtx(t.store, fakes);
  const go = (id: string) => push(ctx, { type: 'INSERT', record: { id, user_id: U } });
  assertEquals((await go('e-p')).action, 'created');
  assertEquals((await go('e-w')).action, 'created');
  assertEquals(await go('e-r'), { action: 'skipped', reason: 'read_only_calendar' });
  assertEquals(await go('e-m'), { action: 'skipped', reason: 'calendar_missing' });
  assertEquals([fakes.primary.remote.size, fakes['work@group'].remote.size, fakes['team@group'].remote.size], [1, 1, 0]);
  assertEquals(fakes['team@group'].calls, []);

  // a delete goes to the calendar the event lived in
  const gid = t.events.get('e-w')!.google_event_id!;
  const del = await push(ctx, { type: 'DELETE', old_record: { id: 'e-w', user_id: U, calendar_id: 'work@group', google_event_id: gid } });
  assertEquals(del.action, 'deleted');
  assertEquals(fakes['work@group'].calls.at(-1), `delete:${gid}`);
  assertEquals(fakes.primary.calls.filter((c) => c.startsWith('delete')), []);

  // old payloads without calendar_id mean primary
  const pg = t.events.get('e-p')!.google_event_id!;
  await push(ctx, { type: 'DELETE', old_record: { id: 'e-p', user_id: U, google_event_id: pg } });
  assertEquals(fakes.primary.calls.at(-1), `delete:${pg}`);

  t.calendars.get('work@group')!.selected = false;
  t.events.get('e-w')!.synced_at = null;
  assertEquals(await go('e-w'), { action: 'skipped', reason: 'calendar_deselected' });
});

Deno.test('retry sweep: selects unsynced edits older than 2 minutes in writable calendars only', async () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const old = '2026-12-07T11:50:00.000Z';
  const fresh = '2026-12-07T11:59:30.000Z';
  assert(needsPush({ synced_at: null, updated_at: old }, now));
  assert(needsPush({ synced_at: '2026-12-07T11:00:00.000Z', updated_at: old }, now));
  assert(!needsPush({ synced_at: old, updated_at: old }, now));   // synced / pulled
  assert(!needsPush({ synced_at: null, updated_at: fresh }, now));   // its own push may still be running

  const t = fakeStore([
    row({ id: 'a', updated_at: old }),                                                   // never pushed
    row({ id: 'b', updated_at: old, synced_at: '2026-12-07T11:00:00.000Z', google_event_id: 'gb' }),   // edit lost
    row({ id: 'c', updated_at: old, synced_at: old }),                                   // in sync
    row({ id: 'd', updated_at: fresh }),                                                 // too young
    row({ id: 'e', updated_at: old, calendar_id: 'team@group' }),                        // reader calendar
    row({ id: 'f', updated_at: old, calendar_id: 'work@group' }),
  ], {}, [calRow('team@group', { access_role: 'reader' }), calRow('work@group', { access_role: 'writer' })]);
  const fakes = { primary: fakeCalendar(), 'work@group': fakeCalendar(), 'team@group': fakeCalendar() };
  fakes.primary.remote.set('gb', { id: 'gb', summary: 'stale', start: { dateTime: '2026-12-06T00:00:00Z' }, end: { dateTime: '2026-12-06T01:00:00Z' } });
  const out = await retrySweep(multiCtx(t.store, fakes), { now });
  assertEquals(out, { pushed: 3, deleted: 0, skipped: 0, failed: 0 });
  assertEquals(t.events.get('a')!.google_event_id !== null, true);
  assertEquals(fakes.primary.calls.includes('patch'), true);   // b: the stale Google copy was patched
  assertEquals(fakes['work@group'].calls, ['insert']);
  assertEquals(fakes['team@group'].calls, []);
  assertEquals(t.events.get('d')!.google_event_id, null);

  // capped per run
  const many = fakeStore(Array.from({ length: 5 }, (_, i) => row({ id: `m${i}`, updated_at: old })));
  const capped = await retrySweep(multiCtx(many.store, { primary: fakeCalendar() }), { now, limit: 2 });
  assertEquals(capped.pushed, 2);
});

Deno.test('tombstones: retried by the sweep, removed after Google confirms (also on 404), kept while Google fails', async () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const t = fakeStore([], {}, [calRow('work@group', { access_role: 'writer' }), calRow('team@group', { access_role: 'reader' })]);
  const mk = (calendar_id: string, google_event_id: string, created_at: string): Tombstone => ({ user_id: U, calendar_id, google_event_id, created_at });
  t.tombstones.push(
    mk('primary', 'g-a', '2026-12-07T11:00:00.000Z'),
    mk('work@group', 'g-b', '2026-12-07T11:00:00.000Z'),
    mk('primary', 'g-young', '2026-12-07T11:59:30.000Z'),   // its own push may still be running
    mk('team@group', 'g-ro', '2026-12-07T11:00:00.000Z'),     // cannot be deleted there: dropped, not retried forever
    mk('gone@group', 'g-x', '2026-12-07T11:00:00.000Z'),      // calendar vanished
  );
  const fakes = { primary: fakeCalendar(), 'work@group': fakeCalendar(), 'team@group': fakeCalendar() };
  const out = await retrySweep(multiCtx(t.store, fakes), { now });
  assertEquals(out.deleted, 2);
  assertEquals(out.skipped, 2);
  assertEquals(t.tombstones.map((x) => x.google_event_id), ['g-young']);
  assertEquals(fakes.primary.calls, ['delete:g-a']);
  assertEquals(fakes['work@group'].calls, ['delete:g-b']);
  assertEquals(fakes['team@group'].calls, []);

  // Google keeps failing: the tombstone stays for the next run
  const t2 = fakeStore();
  t2.tombstones.push(mk('primary', 'g-a', '2026-12-07T11:00:00.000Z'));
  const broken = fakeCalendar();
  broken.cal.deleteEvent = () => Promise.reject(new GoogleApiError(503, 'backendError'));
  const o2 = await retrySweep(multiCtx(t2.store, { primary: broken }), { now });
  assertEquals([o2.failed, t2.tombstones.length], [1, 1]);

  // a pull never resurrects an event whose delete is still pending, and confirms it once Google reports it cancelled
  const t3 = fakeStore();
  t3.tombstones.push(mk('primary', 'g1', '2026-12-07T11:00:00.000Z'), mk('primary', 'g2', '2026-12-07T11:00:00.000Z'));
  const pc = fakeCalendar({ full: { items: [gev('g1'), gev('g2', { status: 'cancelled' }), gev('g3')], sync: 't' } });
  await pull(multiCtx(t3.store, { primary: pc }), t3.acct, t3.cal);
  assertEquals([...t3.events.values()].map((e) => e.google_event_id), ['g3']);
  assertEquals(t3.tombstones.map((x) => x.google_event_id), ['g1']);
});

Deno.test('webhook: a channel pulls only the calendar it watches', async () => {
  const t = fakeStore([], { channel_id: 'ch-p', sync_token: 'tp' }, [calRow('work@group', { channel_id: 'ch-w', sync_token: 'tw' })]);
  const fakes = {
    primary: fakeCalendar({ tp: { items: [gev('gp')], sync: 'tp2' } }),
    'work@group': fakeCalendar({ tw: { items: [gev('gw')], sync: 'tw2' } }),
  };
  const h = calendarHandler({
    authenticate: authAs(),
    serviceRoleKey: () => 'svc',
    ctx: multiCtx(t.store, fakes),
    watch: () => Promise.resolve({ address: 'http://x', channelToken: (c: string) => Promise.resolve(`t-${c}`) }),
    channelToken: (c) => Promise.resolve(`t-${c}`),
  });
  const hook = (id: string) =>
    h(new Request('http://x/calendar-sync/webhook', { method: 'POST', headers: { 'X-Goog-Channel-ID': id, 'X-Goog-Channel-Token': `t-${id}`, 'X-Goog-Resource-State': 'exists' } }));
  const res = await hook('ch-w');
  assertEquals(res.status, 200);
  assertEquals((await res.json()).calendar_id, 'work@group');
  assertEquals(fakes.primary.calls, []);
  assertEquals(fakes['work@group'].calls, ['list:tw:']);
  assertEquals([...t.events.values()].map((e) => [e.calendar_id, e.google_event_id]), [['work@group', 'gw']]);
  assertEquals((await hook('ch-zzz')).status, 410);

  // retry / reconcile / selection routes are service only
  const svc = { Authorization: 'Bearer svc' };
  assertEquals((await h(req('POST', 'http://x/calendar-sync/retry', {}))).status, 401);
  assertEquals((await h(req('POST', 'http://x/calendar-sync/reconcile', {}))).status, 401);
  assertEquals((await h(req('POST', 'http://x/calendar-sync/selection', {}))).status, 401);
  assertEquals((await h(req('POST', 'http://x/calendar-sync/retry', {}, svc))).status, 200);
  const rec = await h(req('POST', 'http://x/calendar-sync/reconcile', {}, svc));
  assertEquals((await rec.json()).calendars, 2);
  assertEquals((await h(req('POST', 'http://x/calendar-sync/selection', {}, svc))).status, 400);
});

Deno.test('reconcile: every selected calendar is pulled from scratch, deselected ones are left alone', async () => {
  const t = fakeStore([], { sync_token: 'tp' }, [calRow('work@group', { sync_token: 'tw' }), calRow('off@group', { selected: false, sync_token: 'to' })]);
  const fakes = {
    primary: fakeCalendar({ full: { items: [gev('gp')], sync: 'p-fresh' } }),
    'work@group': fakeCalendar({ full: { items: [gev('gw')], sync: 'w-fresh' } }),
    'off@group': fakeCalendar(),
  };
  assertEquals(await reconcileAccount(multiCtx(t.store, fakes), t.acct), 2);
  assertEquals([t.calendars.get('primary')!.sync_token, t.calendars.get('work@group')!.sync_token], ['p-fresh', 'w-fresh']);
  assertEquals(t.calendars.get('off@group')!.sync_token, 'to');
  assertEquals(fakes.primary.calls, ['list::']);   // full listing, no sync token
});

Deno.test('token refresh records the granted scopes (and only when they changed)', async () => {
  const t = fakeStore();
  const writes: unknown[] = [];
  const store = { updateAccount: (u: string, p: unknown) => { writes.push([u, p]); return t.store.updateAccount(u, p as never); } };
  let n = 0;
  const source = createAccessTokenSource({
    store,
    decrypt: () => Promise.resolve('refresh'),
    refresh: () => Promise.resolve({ access_token: `at-${++n}`, expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/calendar.events' }),
    now: () => 1_000,
  });
  assertEquals(await source(t.acct), 'at-1');
  assertEquals(t.acct.granted_scopes, 'openid email https://www.googleapis.com/auth/calendar.events');   // existing connection learns it lacks calendarlist
  assertEquals(await source(t.acct), 'at-1');   // cached for the invocation
  assertEquals(writes.length, 1);

  // no scope in the response: nothing is overwritten; same scope again: no write
  const quiet = createAccessTokenSource({ store, decrypt: () => Promise.resolve('r'), refresh: () => Promise.resolve({ access_token: 'x', expires_in: 3600 }) });
  await quiet(t.acct);
  assertEquals(t.acct.granted_scopes?.includes('calendar.events'), true);
  assertEquals(writes.length, 1);

  // a failing write does not fail the sync
  const flaky = createAccessTokenSource({
    store: { updateAccount: () => Promise.reject(new Error('db down')) },
    decrypt: () => Promise.resolve('r'),
    refresh: () => Promise.resolve({ access_token: 'y', expires_in: 3600, scope: 'openid' }),
  });
  assertEquals(await flaky({ ...t.acct, granted_scopes: null }), 'y');
});

Deno.test('pull: a full sync is bounded two years ahead; later occurrences are neither kept nor inserted', async () => {
  const now = Date.parse('2026-12-18T00:00:00Z');
  const far = row({ id: 'far', google_event_id: 'g-far', start_at: '2056-12-08T00:00:00.000Z', end_at: '2056-12-08T01:00:00.000Z', synced_at: 'x' });
  const { store, events, acct, cal: pcal } = fakeStore([far]);
  const { cal } = fakeCalendar({ full: { items: [gev('g1')], sync: 'tok-1' } });
  const windows: { timeMin?: string; timeMax?: string; syncToken?: string }[] = [];
  const list = cal.listEvents;
  cal.listEvents = (p) => {
    windows.push(p);
    return list(p);
  };
  await pull({ ...ctxOf(store, cal), now: () => now }, acct, pcal);
  assertEquals(windows[0].timeMax, new Date(now + 730 * 86_400_000).toISOString());
  assertEquals([...events.values()].map((e) => e.google_event_id), ['g1']);   // the 2056 row left

  // incremental: Google sends every occurrence of a changed series, the window has to be applied here
  const { cal: cal2 } = fakeCalendar({
    'tok-1': { items: [gev('g2'), gev('g-2056', { start: { dateTime: '2056-01-01T00:00:00Z' }, end: { dateTime: '2056-01-01T01:00:00Z' } })], sync: 'tok-2' },
  });
  const seen: { timeMax?: string }[] = [];
  const list2 = cal2.listEvents;
  cal2.listEvents = (p) => {
    seen.push(p);
    return list2(p);
  };
  await pull({ ...ctxOf(store, cal2), now: () => now }, acct, pcal);
  assertEquals(seen[0].timeMax, undefined);
  assertEquals([...events.values()].map((e) => e.google_event_id).sort(), ['g1', 'g2']);
});

Deno.test('pull: a first sync reads the rows once and writes new events in batches, not one request per event', async () => {
  const now = Date.parse('2026-12-18T00:00:00Z');
  const kept = row({ id: 'kept', google_event_id: 'g0', synced_at: 'x' });
  const { store, events, acct, cal: pcal } = fakeStore([kept]);
  const items = Array.from({ length: 450 }, (_, i) => gev(`g${i}`));
  const { cal } = fakeCalendar({ full: { items: [...items, gev('g7')], sync: 'tok-1' } });   // g7 listed twice
  let lookups = 0;
  const batches: number[] = [];
  const byGoogle = store.getEventByGoogleId;
  store.getEventByGoogleId = (...a) => {
    lookups++;
    return byGoogle(...a);
  };
  store.insertPulledMany = async (u, c, list) => {
    batches.push(list.length);
    for (const it of list) await store.insertPulled(u, c, it.googleId, it.fields);
  };
  const res = await pull({ ...ctxOf(store, cal), now: () => now }, acct, pcal);
  assertEquals(lookups, 0);
  assertEquals(batches.reduce((a, b) => a + b, 0), 449);
  assertEquals(batches.length <= 3, true);
  assertEquals('skipped' in res ? -1 : res.inserted, 449);
  assertEquals(new Set([...events.values()].map((e) => e.google_event_id)).size, 450);
  assertEquals(events.size, 450);
});
