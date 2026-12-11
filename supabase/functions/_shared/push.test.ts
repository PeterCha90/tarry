import { assert, assertEquals } from './testing.ts';
import { APNS_PRODUCTION, APNS_SANDBOX, apnsConfigFromEnv, sendApns } from './apns.ts';
import { fcmAccountFromEnv, sendFcm } from './fcm.ts';
import { base64url, pemToDer, signJwt } from './jwt.ts';
import { isPushToken, makePushSender, nativeToken, type PushMessage, pushProvider, toExpoMessage } from './push.ts';

const decoder = new TextDecoder();
const fromB64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pemKey(alg: 'ES256' | 'RS256') {
  const params = alg === 'ES256'
    ? { name: 'ECDSA', namedCurve: 'P-256' }
    : { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  const pair = await crypto.subtle.generateKey(params, true, ['sign', 'verify']) as CryptoKeyPair;
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const b64 = btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n');
  return { pem: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`, publicKey: pair.publicKey };
}

const TOKEN = 'a'.repeat(64);
const msg = (to: string, over: Partial<PushMessage> = {}): PushMessage => ({ to, title: '제출', body: '2시간 뒤 마감이에요', data: { target_type: 'todo', target_id: 't1' }, ...over });

Deno.test('push tokens: the shape picks the provider', () => {
  assertEquals(pushProvider(`apns:${TOKEN}`), 'apns');
  assertEquals(pushProvider('fcm:abc:DEF-123'), 'fcm');
  assertEquals(pushProvider('ExponentPushToken[abc]'), 'expo');
  for (const bad of [null, undefined, '', 'apns:', 'fcm:', TOKEN, 'not-a-push-token']) assert(!isPushToken(bad));
  assertEquals(nativeToken('fcm:abc:DEF-123'), 'abc:DEF-123');   // only the scheme is cut, an FCM token keeps its own colons
  assertEquals(toExpoMessage(msg('ExponentPushToken[a]')).channelId, 'reminders');
});

Deno.test('push router: results keep message order; an unconfigured or failing provider fails only its own', async () => {
  const seen: Record<string, string[]> = { apns: [], expo: [] };
  const send = makePushSender({
    apns: (m) => {
      seen.apns.push(...m.map((x) => x.to));
      return Promise.resolve(m.map(() => ({ ok: true, deviceNotRegistered: false, transient: false })));
    },
    expo: () => Promise.reject(new Error('down')),
  });
  const r = await send([msg('ExponentPushToken[a]'), msg(`apns:${TOKEN}`), msg('fcm:x'), msg('junk'), msg(`apns:${'b'.repeat(64)}`)]);
  assertEquals(r.map((x) => [x.ok, x.transient]), [[false, true], [true, false], [false, false], [false, false], [true, false]]);
  assertEquals(r[2].error, 'fcm push is not configured');
  assertEquals(seen.apns, [`apns:${TOKEN}`, `apns:${'b'.repeat(64)}`]);
});

Deno.test('jwt: ES256 and RS256 tokens verify against the public key; a "\\n"-escaped PEM is accepted', async () => {
  for (const alg of ['ES256', 'RS256'] as const) {
    const { pem, publicKey } = await pemKey(alg);
    const jwt = await signJwt(alg, pem.replace(/\n/g, '\\n'), { kid: 'K1' }, { iss: 'T1', iat: 100 });
    const [h, c, sig] = jwt.split('.');
    assertEquals(JSON.parse(decoder.decode(fromB64Url(h))), { alg, kid: 'K1' });
    assertEquals(JSON.parse(decoder.decode(fromB64Url(c))), { iss: 'T1', iat: 100 });
    const verify = alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' };
    assert(await crypto.subtle.verify(verify, publicKey, fromB64Url(sig), new TextEncoder().encode(`${h}.${c}`)));
  }
  assertEquals(base64url('?>'), 'Pz4');
  assertEquals([...pemToDer('-----BEGIN PRIVATE KEY-----\nAQID\n-----END PRIVATE KEY-----')], [1, 2, 3]);
});

Deno.test('apns: config needs all three secrets; payload and headers; sandbox fallback; dead tokens', async () => {
  assertEquals(apnsConfigFromEnv(() => undefined), null);
  assertEquals(apnsConfigFromEnv((n) => (n === 'APNS_TOPIC' ? undefined : 'x'))?.topic, 'app.tarry.mobile');

  const { pem } = await pemKey('ES256');
  const cfg = { keyP8: pem, keyId: 'KEY1', teamId: 'TEAM1', topic: 'app.tarry.mobile' };
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const answers: Record<string, [number, string]> = {
    [`${APNS_PRODUCTION}/3/device/${'1'.repeat(64)}`]: [200, ''],
    [`${APNS_PRODUCTION}/3/device/${'2'.repeat(64)}`]: [400, 'BadDeviceToken'],   // a build run from Xcode
    [`${APNS_SANDBOX}/3/device/${'2'.repeat(64)}`]: [200, ''],
    [`${APNS_PRODUCTION}/3/device/${'3'.repeat(64)}`]: [400, 'BadDeviceToken'],
    [`${APNS_SANDBOX}/3/device/${'3'.repeat(64)}`]: [400, 'BadDeviceToken'],
    [`${APNS_PRODUCTION}/3/device/${'4'.repeat(64)}`]: [410, 'Unregistered'],
    [`${APNS_PRODUCTION}/3/device/${'5'.repeat(64)}`]: [503, 'ServiceUnavailable'],
  };
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const [status, reason] = answers[url];
    return Promise.resolve(new Response(status === 200 ? null : JSON.stringify({ reason }), { status }));
  }) as unknown as typeof fetch;

  const tokens = ['1', '2', '3', '4', '5'].map((d) => `apns:${d.repeat(64)}`);
  const r = await sendApns([...tokens.map((t) => msg(t, { collapseId: 'n1' })), msg('apns:../../evil')], cfg, { fetchImpl, now: () => 1_000_000 });
  assertEquals(r.map((x) => [x.ok, x.deviceNotRegistered, x.transient]), [
    [true, false, false],
    [true, false, false],
    [false, true, false],
    [false, true, false],
    [false, false, true],
    [false, true, false],   // never sent: not a device token
  ]);
  assertEquals(calls.length, 7);
  const first = calls[0];
  assertEquals(first.body, { aps: { alert: { title: '제출', body: '2시간 뒤 마감이에요' }, sound: 'default' }, body: { target_type: 'todo', target_id: 't1' } });
  assertEquals(first.headers['apns-topic'], 'app.tarry.mobile');
  assertEquals(first.headers['apns-push-type'], 'alert');
  assertEquals(first.headers['apns-collapse-id'], 'n1');
  assertEquals(first.headers['apns-expiration'], '4600');
  const [h, c] = first.headers.authorization.replace('bearer ', '').split('.');
  assertEquals(JSON.parse(decoder.decode(fromB64Url(h))), { alg: 'ES256', kid: 'KEY1' });
  assertEquals(JSON.parse(decoder.decode(fromB64Url(c))), { iss: 'TEAM1', iat: 1000 });
  // one provider token for the whole batch
  assertEquals(new Set(calls.map((x) => x.headers.authorization)).size, 1);

  const broken = await sendApns([msg(tokens[0])], { ...cfg, keyId: 'OTHER', keyP8: 'not a key' }, { fetchImpl });
  assertEquals([broken[0].ok, broken[0].transient], [false, false]);
});

Deno.test('fcm: service account parsing; one access token per batch; data-only payload; dead tokens', async () => {
  assertEquals(fcmAccountFromEnv(undefined), null);
  const warn = console.warn;
  console.warn = () => undefined;
  assertEquals(fcmAccountFromEnv('{"project_id":"p"}'), null);
  assertEquals(fcmAccountFromEnv('nope'), null);
  console.warn = warn;

  const { pem } = await pemKey('RS256');
  const account = fcmAccountFromEnv(JSON.stringify({ type: 'service_account', project_id: 'tarry-p', client_email: 'push@tarry-p.iam.gserviceaccount.com', private_key: pem }))!;
  const sends: { auth: string; message: Record<string, unknown> }[] = [];
  let authCalls = 0;
  const fetchImpl = ((url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      authCalls++;
      assert(String(init.body).includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer'));
      return Promise.resolve(new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 })));
    }
    assertEquals(url, 'https://fcm.googleapis.com/v1/projects/tarry-p/messages:send');
    const message = JSON.parse(String(init.body)).message;
    sends.push({ auth: (init.headers as Record<string, string>).Authorization, message });
    if (message.token === 'gone') {
      return Promise.resolve(new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 }));
    }
    if (message.token === 'busy') return Promise.resolve(new Response('{}', { status: 503 }));
    return Promise.resolve(new Response('{"name":"projects/tarry-p/messages/1"}'));
  }) as unknown as typeof fetch;

  const r = await sendFcm([msg('fcm:ok:1', { collapseId: 'n1' }), msg('fcm:gone'), msg('fcm:busy')], account, { fetchImpl, now: () => 5_000_000 });
  assertEquals(r.map((x) => [x.ok, x.deviceNotRegistered, x.transient]), [[true, false, false], [false, true, false], [false, false, true]]);
  assertEquals(authCalls, 1);
  assertEquals(sends[0].auth, 'Bearer ya29.test');
  assertEquals(sends[0].message, {
    token: 'ok:1',
    android: { priority: 'HIGH', ttl: '3600s', collapse_key: 'n1' },
    data: { title: '제출', message: '2시간 뒤 마감이에요', body: '{"target_type":"todo","target_id":"t1"}', channelId: 'reminders' },
  });
  // the access token is reused while it is still valid
  await sendFcm([msg('fcm:ok:2')], account, { fetchImpl, now: () => 5_060_000 });
  assertEquals(authCalls, 1);

  const down = (() => Promise.resolve(new Response('x', { status: 500 }))) as unknown as typeof fetch;
  const other = { ...account, client_email: 'other@tarry-p.iam.gserviceaccount.com' };
  assert((await sendFcm([msg('fcm:ok:3')], other, { fetchImpl: down }))[0].transient);
});
