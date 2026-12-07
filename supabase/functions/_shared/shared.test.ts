import { assert, assertEquals, assertNotEquals, assertRejects } from './testing.ts';
import { decryptToken, encryptToken, fromB64Url, pkceChallenge, toB64Url } from './crypto.ts';
import { mintRelayToken, RELAY_TOKEN_TTL_SECONDS, verifyRelayToken } from './relay-token.ts';
import { lockStatus } from './ratelimit.ts';
import { evaluateSubscription, featureAccess } from './subscription.ts';
import { chunk, isExpoPushToken, sendExpoPush } from './expo.ts';
import { buildReminderMessage, formatDurationKo, formatRemaining } from './reminder-text.ts';
import * as sharedReminders from '../../../packages/shared/src/reminders.ts';

const KEY = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

Deno.test('base64url roundtrip', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(33));
  assertEquals(fromB64Url(toB64Url(bytes)), bytes);
});

Deno.test('PKCE S256 matches the RFC 7636 vector', async () => {
  assertEquals(
    await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  );
});

Deno.test('AES-GCM token encryption: roundtrip, random IV, tamper / wrong key / wrong AAD fail', async () => {
  const a = await encryptToken('1//refresh-token', KEY, 'user-1');
  const b = await encryptToken('1//refresh-token', KEY, 'user-1');
  assertNotEquals(a, b);
  assert(a.startsWith('v1.') && !a.includes('refresh-token'));
  assertEquals(await decryptToken(a, KEY, 'user-1'), '1//refresh-token');
  await assertRejects(() => decryptToken(a, KEY, 'user-2'));
  const other = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  await assertRejects(() => decryptToken(a, other, 'user-1'));
  const [v, iv, ct] = a.split('.');
  const flipped = ct.slice(0, -2) + (ct.endsWith('A') ? 'B' : 'A') + ct.slice(-1);
  await assertRejects(() => decryptToken(`${v}.${iv}.${flipped}`, KEY, 'user-1'));
  await assertRejects(() => encryptToken('x', btoa('short')), Error, '32 bytes');
});

Deno.test('relay token: format, 10 minute expiry, signature checks', async () => {
  const now = 1_800_000_000_000;
  const { token, claims } = await mintRelayToken({ user_id: 'u', device_id: 'd' }, 'secret', now);
  assertEquals(claims, { user_id: 'u', device_id: 'd', exp: now / 1000 + RELAY_TOKEN_TTL_SECONDS });
  assertEquals(RELAY_TOKEN_TTL_SECONDS, 600);
  assertEquals(token.split('.').length, 2);
  assertEquals(JSON.parse(new TextDecoder().decode(fromB64Url(token.split('.')[0]))), claims);
  assertEquals(await verifyRelayToken(token, 'secret', now + 1000), claims);
  assertEquals(await verifyRelayToken(token, 'other', now), null);
  assertEquals(await verifyRelayToken(token, 'secret', now + 601_000), null);
  const [p, s] = token.split('.');
  const forged = toB64Url(new TextEncoder().encode(JSON.stringify({ ...claims, user_id: 'x' })));
  assertEquals(await verifyRelayToken(`${forged}.${s}`, 'secret', now), null);
  assert(p.length > 0);
});

Deno.test('rate limit: 5 failures in 10 min lock for 10 min after the last failure', () => {
  const t0 = 1_000_000_000;
  const m = 60_000;
  assertEquals(lockStatus([t0, t0 + m, t0 + 2 * m, t0 + 3 * m], t0 + 4 * m).locked, false);
  const five = [t0, t0 + m, t0 + 2 * m, t0 + 3 * m, t0 + 4 * m];
  const s = lockStatus(five, t0 + 5 * m);
  assertEquals(s.locked, true);
  assertEquals(s.retryAfterSeconds, 9 * 60);
  assertEquals(lockStatus(five, t0 + 4 * m + 10 * m).locked, false);
  // failures older than the window do not count
  assertEquals(lockStatus([t0, t0, t0, t0, t0], t0 + 11 * m).locked, false);
});

Deno.test('subscription evaluation (SUB-4)', () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  assertEquals(evaluateSubscription(null, now).status, 'none');
  assertEquals(evaluateSubscription(null, now).entitled, true);
  const base = { plan: 'pro', store: 'apple' };
  assertEquals(evaluateSubscription({ ...base, status: 'active', expires_at: '2027-01-01T00:00:00Z' }, now).entitled, true);
  assertEquals(evaluateSubscription({ ...base, status: 'active', expires_at: null }, now).entitled, true);
  assertEquals(evaluateSubscription({ ...base, status: 'trial', expires_at: '2026-12-10T00:00:00Z' }, now).status, 'trial');
  const lapsed = evaluateSubscription({ ...base, status: 'active', expires_at: '2026-12-04T00:00:00Z' }, now);
  assertEquals(lapsed.status, 'expired');
  assertEquals(featureAccess(lapsed), { read: true, ai: false, file_share: false, backup: false });
  assertEquals(evaluateSubscription({ ...base, status: 'expired', expires_at: null }, now).entitled, false);
});

Deno.test('expo: token shape, chunking, ticket mapping', async () => {
  assert(isExpoPushToken('ExponentPushToken[abc]'));
  assert(!isExpoPushToken('fcm-token') && !isExpoPushToken(null));
  assertEquals(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);

  const msgs = ['a', 'b', 'c'].map((x) => ({ to: `ExponentPushToken[${x}]`, title: 't', body: 'b' }));
  const fakeFetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({
        data: [{ status: 'ok' }, { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }, { status: 'error', message: 'slow', details: { error: 'MessageRateExceeded' } }],
      })),
    )) as unknown as typeof fetch;
  const r = await sendExpoPush(msgs, { fetchImpl: fakeFetch, accessToken: 'tok' });
  assertEquals(r.map((x) => [x.ok, x.deviceNotRegistered, x.transient]), [[true, false, false], [false, true, false], [false, false, true]]);

  const down = (() => Promise.resolve(new Response('x', { status: 503 }))) as unknown as typeof fetch;
  const r2 = await sendExpoPush(msgs, { fetchImpl: down });
  assert(r2.every((x) => !x.ok && x.transient));
});

Deno.test('reminder text is identical to @tarry/shared', () => {
  for (const min of [0, 1, 5, 59, 60, 90, 120, 1439, 1440, 1500, 2 * 1440 + 3 * 60 + 5]) {
    assertEquals(formatDurationKo(min), sharedReminders.formatDurationKo(min));
  }
  for (const ms of [-1, 0, 30_000, 60_000, 90 * 60_000, 26 * 3_600_000]) {
    assertEquals(formatRemaining(ms, 'due'), sharedReminders.formatRemaining(ms, 'due'));
    assertEquals(formatRemaining(ms, 'start'), sharedReminders.formatRemaining(ms, 'start'));
  }
});

Deno.test('reminder message copy', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  const n = {
    id: 'n', user_id: 'u', reminder_id: 'r', fire_at: '2026-12-05T10:00:00Z', target_type: 'todo' as const,
    target_id: 't', offset_min: 120, title: '보고서 제출', target_at: '2026-12-05T12:00:00Z',
  };
  assertEquals(buildReminderMessage(n, now), { title: '보고서 제출', body: '2시간 뒤 마감이에요' });
  assertEquals(buildReminderMessage({ ...n, target_type: 'event', title: '  ' }, now), { title: '일정', body: '2시간 뒤 시작해요' });
});

Deno.test('isServiceCall: service key or the internal function token, nothing else', async () => {
  const { isServiceCall, requireServiceRole } = await import('./auth.ts');
  const req = (token?: string) => new Request('https://x/functions/v1/send-reminders', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  assert(isServiceCall(req('svc-key'), 'svc-key', undefined));
  assert(isServiceCall(req('internal-tok'), 'svc-key', 'internal-tok')); // what pg_net sends after migration 20261207000001
  assert(!isServiceCall(req('other'), 'svc-key', 'internal-tok'));
  assert(!isServiceCall(req(), 'svc-key', 'internal-tok'));
  assert(!isServiceCall(req(''), '', undefined)); // empty keys never match
  let threw = false;
  try {
    requireServiceRole(req('other'), 'svc-key', 'internal-tok');
  } catch {
    threw = true;
  }
  assert(threw);
});
