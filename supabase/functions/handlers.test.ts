// Handler-level tests with in-memory ports (no network).
import { assert, assertEquals, authAs, DEV, req, UID } from './_shared/testing.ts';
import { HttpError } from './_shared/http.ts';
import { verifyRelayToken } from './_shared/relay-token.ts';
import { createHandler as pairHandler, type PairDeviceDeps } from './pair-device/handler.ts';
import { type Challenge, createHandler as releaseHandler, type ForceReleaseDeps } from './force-release-core/handler.ts';
import { createHandler as relayHandler, type RelayTokenDeps } from './relay-token/handler.ts';
import { createHandler as deleteHandler } from './delete-account/handler.ts';
import { run as runReminders, type SendRemindersDeps } from './send-reminders/handler.ts';
import { createHandler as subHandler } from './subscription-status/handler.ts';
import { createHandler as oauthHandler, type OAuthState, isAllowedRedirect } from './google-oauth/handler.ts';
import { createHandler as calendarHandler } from './calendar-sync/handler.ts';
import type { DueNotification } from './_shared/reminder-text.ts';
import type { SyncContext } from './_shared/calendar-sync-core.ts';

const body = async (r: Response) => await r.json();
const U = 'https://x.test/functions/v1';

// ------------------------------------------------------------------------------ pair-device
function pairDeps(over: Partial<PairDeviceDeps> = {}) {
  const failures: number[] = [];
  const state = { claims: 0, bound: [] as string[] };
  const deps: PairDeviceDeps = {
    authenticate: authAs(),
    recentFailures: (_u, since) => Promise.resolve(failures.filter((t) => t > since)),
    recordFailure: (_u, at) => {
      failures.push(at);
      return Promise.resolve();
    },
    clearFailures: () => {
      failures.length = 0;
      return Promise.resolve();
    },
    claim: (_jwt, a) => {
      state.claims++;
      return Promise.resolve(a.code === '123456'
        ? { ok: true as const, device: { id: DEV, name: a.deviceName } }
        : { ok: false as const, message: 'invalid_pairing_code' });
    },
    bindSession: (_j, id) => {
      state.bound.push(id);
      return Promise.resolve();
    },
    now: () => 1_800_000_000_000,
    ...over,
  };
  return { deps, failures, state };
}
const claimBody = (code: string) => ({ code, device_name: '폰', device_type: 'mobile', platform: 'ios', public_key: 'pk' });

Deno.test('pair-device: success binds the session and clears failures', async () => {
  const { deps, state } = pairDeps();
  const r = await pairHandler(deps)(req('POST', `${U}/pair-device`, claimBody('123456')));
  assertEquals(r.status, 200);
  assertEquals((await body(r)).device.id, DEV);
  assertEquals(state.bound, [DEV]);
});

Deno.test('pair-device: 5 failed claims lock the user for 10 minutes, even for the right code', async () => {
  const { deps, state } = pairDeps();
  const h = pairHandler(deps);
  for (let i = 0; i < 5; i++) assertEquals((await h(req('POST', `${U}/pair-device`, claimBody('000000')))).status, 404);
  const locked = await h(req('POST', `${U}/pair-device`, claimBody('123456')));
  assertEquals(locked.status, 429);
  assertEquals(locked.headers.get('Retry-After'), '600');
  assertEquals((await body(locked)).error, 'too_many_attempts');
  assertEquals(state.claims, 5);   // the RPC is not even called while locked
});

Deno.test('pair-device: validation, auth and expired codes', async () => {
  const { deps } = pairDeps({ claim: () => Promise.resolve({ ok: false, message: 'pairing_code_expired' }) });
  const h = pairHandler(deps);
  assertEquals((await h(req('POST', `${U}/pair-device`, claimBody('12ab')))).status, 400);
  assertEquals((await h(req('POST', `${U}/pair-device`, { code: '123456' }))).status, 400);
  assertEquals((await h(req('POST', `${U}/pair-device`, claimBody('123456')))).status, 410);
  assertEquals((await h(req('GET', `${U}/pair-device`))).status, 405);
  const anon = pairHandler({ ...deps, authenticate: () => Promise.reject(new HttpError(401, 'unauthorized')) });
  assertEquals((await anon(req('POST', `${U}/pair-device`, claimBody('123456')))).status, 401);
});

// ------------------------------------------------------------------------------ force-release-core
function releaseDeps(over: Partial<ForceReleaseDeps> = {}) {
  let challenge: Challenge | null = null;
  let t = 1_800_000_000_000;
  const log: string[] = [];
  const deps: ForceReleaseDeps = {
    authenticate: authAs(),
    verifyPassword: (_e, p) => Promise.resolve(p === 'correct'),
    sendOtp: () => {
      log.push('otp-sent');
      return Promise.resolve();
    },
    verifyOtp: (_e, tok) => Promise.resolve(tok === '123456'),
    getChallenge: () => Promise.resolve(challenge),
    saveChallenge: (_u, patch) => {
      challenge = { user_id: UID, password_verified_at: null, otp_sent_at: null, otp_verified_at: null, failed_attempts: 0, locked_until: null, ...challenge, ...patch };
      return Promise.resolve();
    },
    consumeChallenge: () => {
      const c = challenge;
      challenge = null;
      return Promise.resolve(c);
    },
    findActiveCore: () => Promise.resolve({ id: DEV, session_id: 'sess-core' }),
    revokeDevice: (_u, id) => {
      log.push(`revoke:${id}`);
      return Promise.resolve();
    },
    revokeSession: (_u, sid) => {
      log.push(`session:${sid}`);
      return Promise.resolve(true);
    },
    broadcast: (_u, event) => {
      log.push(`broadcast:${event}`);
      return Promise.resolve(true);
    },
    now: () => t,
    ...over,
  };
  return { deps, log, advance: (ms: number) => (t += ms), get challenge() { return challenge; } };
}
const act = (h: ReturnType<typeof releaseHandler>, b: unknown) => h(req('POST', `${U}/force-release-core`, b));

Deno.test('force-release: password -> otp -> release revokes the core, its session, and broadcasts', async () => {
  const t = releaseDeps();
  const h = releaseHandler(t.deps);
  assertEquals((await act(h, { action: 'verify_password', password: 'correct' })).status, 200);
  assertEquals((await act(h, { action: 'verify_otp', otp: '123456' })).status, 200);
  const r = await act(h, { action: 'release', core_device_id: DEV });
  assertEquals(r.status, 200);
  assertEquals(await body(r), { released: true, device_id: DEV, session_revoked: true });
  assertEquals(t.log, ['otp-sent', `revoke:${DEV}`, 'session:sess-core', 'broadcast:core_released']);
  // single use
  assertEquals((await act(h, { action: 'release' })).status, 403);
});

Deno.test('force-release: cannot skip steps, wrong credentials rejected', async () => {
  const t = releaseDeps();
  const h = releaseHandler(t.deps);
  assertEquals((await act(h, { action: 'release' })).status, 403);
  assertEquals((await act(h, { action: 'verify_otp', otp: '123456' })).status, 409);   // password first
  assertEquals((await act(h, { action: 'verify_password', password: 'nope' })).status, 401);
  await act(h, { action: 'verify_password', password: 'correct' });
  assertEquals((await act(h, { action: 'verify_otp', otp: '999999' })).status, 401);
  assertEquals((await act(h, { action: 'release' })).status, 403);   // password only is not enough (and consumes)
  assertEquals(t.log.filter((l) => l.startsWith('revoke')).length, 0);
});

Deno.test('force-release: verification older than 10 minutes is rejected', async () => {
  const t = releaseDeps();
  const h = releaseHandler(t.deps);
  await act(h, { action: 'verify_password', password: 'correct' });
  await act(h, { action: 'verify_otp', otp: '123456' });
  t.advance(10 * 60_000 + 1);
  assertEquals((await act(h, { action: 'release' })).status, 403);
  // otp step after the password window closed
  const t2 = releaseDeps();
  const h2 = releaseHandler(t2.deps);
  await act(h2, { action: 'verify_password', password: 'correct' });
  t2.advance(11 * 60_000);
  assertEquals((await act(h2, { action: 'verify_otp', otp: '123456' })).status, 409);
});

Deno.test('force-release: 5 wrong passwords lock; revoke_session failure does not undo the release', async () => {
  const t = releaseDeps();
  const h = releaseHandler(t.deps);
  for (let i = 0; i < 4; i++) assertEquals((await act(h, { action: 'verify_password', password: 'x' })).status, 401);
  assertEquals((await act(h, { action: 'verify_password', password: 'x' })).status, 429);
  const locked = await act(h, { action: 'verify_password', password: 'correct' });
  assertEquals(locked.status, 429);
  assert(Number(locked.headers.get('Retry-After')) > 0);

  const t2 = releaseDeps({ revokeSession: () => Promise.reject(new Error('boom')) });
  const h2 = releaseHandler(t2.deps);
  await act(h2, { action: 'verify_password', password: 'correct' });
  await act(h2, { action: 'verify_otp', otp: '123456' });
  const r = await act(h2, { action: 'release' });
  assertEquals((await body(r)).session_revoked, false);
  assertEquals(r.status, 200);
  assertEquals((await act(h, { action: 'bogus' })).status, 400);
});

// ------------------------------------------------------------------------------ relay-token
Deno.test('relay-token: active device + entitled subscription gets a 10 minute HMAC token', async () => {
  const deps = {
    authenticate: authAs(),
    loadDevice: (_u: string, id: string) => Promise.resolve({ id, user_id: UID, revoked_at: null }),
    loadSubscription: () => Promise.resolve({ status: 'active' as const, entitled: true, plan: 'pro', store: null, expires_at: null }),
    secret: () => 's3cret',
    now: () => 1_800_000_000_000,
  };
  const r = await relayHandler(deps)(req('POST', `${U}/relay-token`, { device_id: DEV }));
  assertEquals(r.status, 200);
  const b = await body(r);
  assertEquals(b.expires_in, 600);
  assertEquals(await verifyRelayToken(b.token, 's3cret', 1_800_000_000_000), { user_id: UID, device_id: DEV, exp: 1_800_000_600 });
});

Deno.test('relay-token: revoked device, foreign device and expired subscription are refused', async () => {
  const base: RelayTokenDeps = {
    authenticate: authAs(),
    loadDevice: (_u: string, id: string) => Promise.resolve({ id, user_id: UID, revoked_at: null as string | null }),
    loadSubscription: () => Promise.resolve({ status: 'active', entitled: true, plan: 'pro', store: null, expires_at: null }),
    secret: () => 's',
  };
  const call = (d: RelayTokenDeps) => relayHandler(d)(req('POST', `${U}/relay-token`, { device_id: DEV }));
  assertEquals((await call({ ...base, loadDevice: () => Promise.resolve({ id: DEV, user_id: UID, revoked_at: '2026-12-01T00:00:00Z' }) })).status, 403);
  assertEquals((await call({ ...base, loadDevice: () => Promise.resolve(null as never) })).status, 404);
  assertEquals((await call({ ...base, loadDevice: () => Promise.resolve({ id: DEV, user_id: 'other', revoked_at: null }) })).status, 404);
  const expired = await call({ ...base, loadSubscription: () => Promise.resolve({ status: 'expired' as const, entitled: false, plan: 'pro', store: null, expires_at: null }) });
  assertEquals(expired.status, 403);
  assertEquals((await body(expired)).error, 'subscription_expired');
  assertEquals((await relayHandler(base)(req('POST', `${U}/relay-token`, {}))).status, 400);
});

// ------------------------------------------------------------------------------ subscription-status
Deno.test('subscription-status reports feature gates', async () => {
  const h = subHandler({
    authenticate: authAs(),
    loadSubscription: () => Promise.resolve({ status: 'expired', entitled: false, plan: 'pro', store: 'apple', expires_at: '2026-12-01T00:00:00Z' }),
  });
  const b = await body(await h(req('GET', `${U}/subscription-status`)));
  assertEquals(b.features, { read: true, ai: false, file_share: false, backup: false });
});

// ------------------------------------------------------------------------------ delete-account
Deno.test('delete-account: order of steps and abort when the relay fails', async () => {
  const log: string[] = [];
  const deps = {
    authenticate: authAs(),
    disconnectGoogle: () => {
      log.push('google');
      return Promise.reject(new Error('google down'));   // best effort
    },
    deleteRelayData: () => {
      log.push('relay');
      return Promise.resolve('done' as const);
    },
    deleteStorageObjects: () => {
      log.push('storage');
      return Promise.resolve();
    },
    deleteAuthUser: () => {
      log.push('user');
      return Promise.resolve();
    },
  };
  assertEquals((await deleteHandler(deps)(req('POST', `${U}/delete-account`, {}))).status, 400);   // needs confirm
  assertEquals(log, []);
  const ok = await deleteHandler(deps)(req('POST', `${U}/delete-account`, { confirm: true }));
  assertEquals(await body(ok), { deleted: true, relay: 'done' });
  assertEquals(log, ['google', 'relay', 'storage', 'user']);

  log.length = 0;
  const failing = await deleteHandler({ ...deps, deleteRelayData: () => Promise.reject(new Error('503')) })(req('POST', `${U}/delete-account`, { confirm: true }));
  assertEquals(failing.status, 502);
  assert(!log.includes('user'));   // nothing irreversible happened
});

// ------------------------------------------------------------------------------ send-reminders
const due = (id: string, over: Partial<DueNotification> = {}): DueNotification => ({
  id, user_id: UID, reminder_id: `r-${id}`, fire_at: '2026-12-05T10:00:00Z', target_type: 'todo', target_id: 't',
  offset_min: 120, title: '제출', target_at: '2026-12-05T12:00:00Z', ...over,
});

function reminderDeps(rows: DueNotification[], over: Partial<SendRemindersDeps> = {}) {
  const sent: string[] = [];
  const released: string[] = [];
  const cleared: string[] = [];
  const broadcasts: { event: string; payload: Record<string, unknown> }[] = [];
  let pending = [...rows];
  const deps: SendRemindersDeps = {
    serviceRoleKey: () => 'svc',
    claim: () => {
      const r = pending;
      pending = [];   // claiming is destructive, like sent_at in SQL
      return Promise.resolve(r);
    },
    release: (id) => {
      released.push(id);
      return Promise.resolve();
    },
    mobileDevices: () => Promise.resolve([
      { id: 'm1', user_id: UID, push_token: 'ExponentPushToken[good]' },
      { id: 'm2', user_id: UID, push_token: 'ExponentPushToken[dead]' },
      { id: 'm3', user_id: UID, push_token: 'not-a-push-token' },
      { id: 'm4', user_id: UID, push_token: 'apns:good0123456789abcdef0123456789abcdef' },
    ]),
    clearPushToken: (id) => {
      cleared.push(id);
      return Promise.resolve();
    },
    broadcast: (_u, event, payload) => {
      broadcasts.push({ event, payload });
      return Promise.resolve(true);
    },
    sendPush: (messages) => {
      sent.push(...messages.map((m) => m.to));
      return Promise.resolve(messages.map((message) => ({
        ok: message.to.includes('good'),
        deviceNotRegistered: message.to.includes('dead'),
        transient: false,
      })));
    },
    now: () => Date.parse('2026-12-05T10:00:30Z'),
    ...over,
  };
  return { deps, sent, released, cleared, broadcasts };
}

Deno.test('send-reminders: broadcast to PC, push to every known token shape, dead tokens cleared', async () => {
  const t = reminderDeps([due('n1')]);
  const s = await runReminders(t.deps, Date.parse('2026-12-05T10:00:30Z'));
  assertEquals(s, { claimed: 1, broadcasted: 1, pushed: 2, released: 0, invalidTokens: 1 });
  assertEquals(t.sent, ['ExponentPushToken[good]', 'ExponentPushToken[dead]', 'apns:good0123456789abcdef0123456789abcdef']);
  assertEquals(t.cleared, ['m2']);
  assertEquals(t.broadcasts[0].event, 'notification');
  assertEquals(t.broadcasts[0].payload.body, '1시간 59분 뒤 마감이에요');
  assertEquals(t.broadcasts[0].payload.notification_id, 'n1');
});

Deno.test('send-reminders: idempotent across repeated runs; nothing due is a no-op', async () => {
  const t = reminderDeps([due('n1'), due('n2', { target_type: 'event' })]);
  const first = await runReminders(t.deps, Date.now());
  const second = await runReminders(t.deps, Date.now());
  assertEquals(first.claimed, 2);
  assertEquals(second, { claimed: 0, broadcasted: 0, pushed: 0, released: 0, invalidTokens: 0 });
  assertEquals(t.broadcasts.length, 2);
});

Deno.test('send-reminders: releases for retry only when no channel accepted it and failure was transient', async () => {
  const t = reminderDeps([due('n1')], {
    broadcast: () => Promise.resolve(false),
    sendPush: (messages) => Promise.resolve(messages.map(() => ({ ok: false, deviceNotRegistered: false, transient: true }))),
  });
  assertEquals((await runReminders(t.deps, Date.now())).released, 1);
  assertEquals(t.released, ['n1']);

  const ok = reminderDeps([due('n1')], { sendPush: (m) => Promise.resolve(m.map(() => ({ ok: false, deviceNotRegistered: false, transient: true }))) });
  assertEquals((await runReminders(ok.deps, Date.now())).released, 0);   // broadcast delivered, so no duplicate retry
});

Deno.test('send-reminders HTTP: only the service role may call it', async () => {
  const { createHandler } = await import('./send-reminders/handler.ts');
  const h = createHandler(reminderDeps([]).deps);
  assertEquals((await h(req('POST', `${U}/send-reminders`, {}, { Authorization: 'Bearer user-jwt' }))).status, 401);
  assertEquals((await h(req('POST', `${U}/send-reminders`, {}, { Authorization: 'Bearer svc' }))).status, 200);
});

// ------------------------------------------------------------------------------ google-oauth
Deno.test('google-oauth: redirect allow-list', () => {
  assert(isAllowedRedirect('tarry://oauth/google'));
  assert(isAllowedRedirect('http://127.0.0.1:51234/cb'));
  assert(isAllowedRedirect('http://localhost:1420/cb'));
  assert(!isAllowedRedirect('https://evil.example/cb'));
  assert(!isAllowedRedirect('http://127.0.0.1.evil.example/cb'));
  assert(!isAllowedRedirect('http://user:pw@127.0.0.1/cb'));
  assert(!isAllowedRedirect('javascript:alert(1)'));
  assert(isAllowedRedirect('exp://192.168.0.2:8081/--/oauth', ['exp://192.168.0.2:8081']));
});

function oauthDeps() {
  const states = new Map<string, OAuthState>();
  const log: string[] = [];
  const saved: { userId: string; refreshToken: string; email: string | null; grantedScopes: string | null }[] = [];
  const deps = {
    authenticate: authAs(),
    clientId: () => 'cid',
    callbackUrl: () => `${U}/google-oauth/callback`,
    saveState: (s: OAuthState) => {
      states.set(s.state, s);
      return Promise.resolve();
    },
    consumeState: (st: string) => {
      const s = states.get(st) ?? null;
      states.delete(st);
      return Promise.resolve(s);
    },
    exchangeCode: (p: { code: string; verifier: string; redirectUri: string }) => {
      log.push(`exchange:${p.code}:${p.verifier.length}`);
      const idPayload = btoa(JSON.stringify({ email: 'me@gmail.com' })).replaceAll('=', '');
      return Promise.resolve({
        access_token: 'at', expires_in: 3600, refresh_token: p.code === 'norefresh' ? undefined : 'rt', scope: 'openid email https://www.googleapis.com/auth/calendar.events',
        id_token: `h.${idPayload}.s`,
      });
    },
    saveAccount: (userId: string, p: { refreshToken: string; email: string | null; grantedScopes: string | null }) => {
      saved.push({ userId, ...p });
      return Promise.resolve();
    },
    afterConnect: () => {
      log.push('sync');
      return Promise.reject(new Error('sync failed'));   // must not break the flow
    },
    disconnect: () => {
      log.push('disconnect');
      return Promise.resolve();
    },
    now: () => 1_800_000_000_000,
  };
  return { deps, states, log, saved };
}

Deno.test('google-oauth: start builds a PKCE + offline URL, callback stores the token and redirects', async () => {
  const t = oauthDeps();
  const h = oauthHandler(t.deps);
  const started = await body(await h(req('POST', `${U}/google-oauth/start`, { redirect_uri: 'tarry://oauth/google' })));
  const url = new URL(started.url);
  assertEquals(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assertEquals(url.searchParams.get('code_challenge_method'), 'S256');
  assertEquals(url.searchParams.get('access_type'), 'offline');
  assertEquals(url.searchParams.get('prompt'), 'consent');
  assertEquals(url.searchParams.get('redirect_uri'), `${U}/google-oauth/callback`);
  assert(url.searchParams.get('scope')!.includes('calendar.events'));
  assert(url.searchParams.get('scope')!.includes('calendar.calendarlist.readonly'));
  const state = url.searchParams.get('state')!;
  const stored = t.states.get(state)!;
  assertEquals(stored.user_id, UID);
  assert(!started.url.includes(stored.code_verifier));   // verifier never leaves the server

  const cb = await h(new Request(`${U}/google-oauth/callback?code=abc&state=${state}`));
  assertEquals(cb.status, 302);
  const loc = new URL(cb.headers.get('Location')!);
  assertEquals(loc.protocol, 'tarry:');
  assertEquals(loc.searchParams.get('status'), 'success');
  assertEquals(loc.searchParams.get('email'), 'me@gmail.com');
  assertEquals(t.saved, [{
    userId: UID, refreshToken: 'rt', email: 'me@gmail.com',
    grantedScopes: 'openid email https://www.googleapis.com/auth/calendar.events',
  }]);

  // state is single use
  assertEquals((await h(new Request(`${U}/google-oauth/callback?code=abc&state=${state}`))).status, 400);
});

Deno.test('google-oauth: bad redirects, denied consent, missing refresh token, expired state', async () => {
  const t = oauthDeps();
  const h = oauthHandler(t.deps);
  assertEquals((await h(req('POST', `${U}/google-oauth/start`, { redirect_uri: 'https://evil.example' }))).status, 400);

  const startAndGet = async (query: string, redirect = 'http://127.0.0.1:5000/done') => {
    const s = await body(await h(req('POST', `${U}/google-oauth/start`, { redirect_uri: redirect })));
    const state = new URL(s.url).searchParams.get('state')!;
    return await h(new Request(`${U}/google-oauth/callback?${query}&state=${state}`));
  };
  const denied = await startAndGet('error=access_denied');
  assertEquals(new URL(denied.headers.get('Location')!).searchParams.get('reason'), 'access_denied');
  const noRefresh = await startAndGet('code=norefresh');
  assertEquals(new URL(noRefresh.headers.get('Location')!).searchParams.get('reason'), 'no_refresh_token');
  assertEquals(t.saved.length, 0);

  const s = await body(await h(req('POST', `${U}/google-oauth/start`, { redirect_uri: 'tarry://x' })));
  const state = new URL(s.url).searchParams.get('state')!;
  t.states.get(state)!.expires_at = new Date(1_800_000_000_000 - 1).toISOString();
  assertEquals((await h(new Request(`${U}/google-oauth/callback?code=abc&state=${state}`))).status, 400);

  assertEquals(await body(await h(req('POST', `${U}/google-oauth/disconnect`))), { disconnected: true });
});

// ------------------------------------------------------------------------------ calendar-sync routes
Deno.test('calendar-sync: service-only routes, webhook token check, handshake', async () => {
  const account = {
    user_id: UID, refresh_token: 'e', granted_scopes: null, sync_error: 'invalid_grant',
  };
  const calendar = {
    user_id: UID, calendar_id: 'primary', selected: true, sync_token: null, channel_id: 'ch1', channel_resource_id: 'r',
    channel_expires_at: null, last_synced_at: null, sync_error: null,
  };
  const ctx = {
    store: {
      getCalendarByChannel: (id: string) => Promise.resolve(id === 'ch1' ? calendar : null),
      getAccount: () => Promise.resolve(account),
      listAccounts: () => Promise.resolve([account]),
      listAllCalendars: () => Promise.resolve([calendar]),
    },
    calendarFor: () => Promise.reject(new Error('should not be called')),
  } as unknown as SyncContext;
  const h = calendarHandler({
    authenticate: authAs(),
    serviceRoleKey: () => 'svc',
    ctx,
    watch: () => Promise.resolve({ address: 'http://x', channelToken: (c: string) => Promise.resolve(`t-${c}`) }),
    channelToken: (c) => Promise.resolve(`t-${c}`),
  });
  const svc = { Authorization: 'Bearer svc' };
  assertEquals((await h(req('POST', `${U}/calendar-sync/poll`, {}))).status, 401);
  assertEquals((await h(req('POST', `${U}/calendar-sync/poll`, {}, svc))).status, 200);
  assertEquals((await h(req('POST', `${U}/calendar-sync/renew`, {}, svc))).status, 200);
  assertEquals((await h(req('POST', `${U}/calendar-sync/nope`, {}, svc))).status, 404);

  const hook = (id: string, token: string, state: string) =>
    h(new Request(`${U}/calendar-sync/webhook`, { method: 'POST', headers: { 'X-Goog-Channel-ID': id, 'X-Goog-Channel-Token': token, 'X-Goog-Resource-State': state } }));
  assertEquals((await hook('ch1', 'wrong', 'exists')).status, 401);
  assertEquals((await hook('ch1', 't-ch1', 'sync')).status, 200);
  assertEquals((await hook('zzz', 't-zzz', 'exists')).status, 410);
  // DB-webhook push with a service bearer and a bad type
  assertEquals((await h(req('POST', `${U}/calendar-sync/push`, { type: 'NOPE' }, svc))).status, 400);
  // client push needs a user token and an event id
  assertEquals((await h(req('POST', `${U}/calendar-sync/push`, {}))).status, 400);
});
