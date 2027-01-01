import { describe, expect, it, vi } from 'vitest';
import { verifyMessage, signMessage, type Device } from '@tarry/shared';
import { callbackParams, createAuthApi, REAUTH_VALID_MS } from '../../src/auth.js';
import { createDevicesApi, deriveAiEnabled, deriveCoreStatus, parsePairingInput, pairingUri } from '../../src/devices.js';
import { fakeSupabase, makeCtx, memoryKeyStore, op, registeredKeyStore, type Call } from '../helpers/fake-supabase.js';

const device = (over: Partial<Device> = {}): Device => ({
  id: 'd1',
  user_id: 'user-1',
  type: 'pc',
  name: 'Mac',
  is_core: true,
  push_token: null,
  last_seen_at: '2026-12-05T11:59:00.000Z',
  memory_enabled: false,
  memory_status: 'unavailable',
  public_key: 'pk',
  revoked_at: null,
  platform: 'macos',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...over,
});

describe('deriveCoreStatus (90 s rule)', () => {
  const now = Date.parse('2026-12-05T12:00:00.000Z');
  it('online within 90 s, offline after', () => {
    expect(deriveCoreStatus([device({ last_seen_at: new Date(now - 90_000).toISOString() })], now).state).toBe('online');
    expect(deriveCoreStatus([device({ last_seen_at: new Date(now - 90_001).toISOString() })], now).state).toBe('offline');
  });
  it('none without an active core; ignores revoked and non-core devices', () => {
    expect(deriveCoreStatus([], now).state).toBe('none');
    expect(deriveCoreStatus([device({ is_core: false })], now).state).toBe('none');
    expect(deriveCoreStatus([device({ revoked_at: '2026-12-05T00:00:00Z' })], now).state).toBe('none');
  });
  it('never-seen core is offline', () => {
    const s = deriveCoreStatus([device({ last_seen_at: null })], now);
    expect(s).toMatchObject({ state: 'offline', online: false, lastSeenAt: null });
  });
});

describe('pairing input', () => {
  it('accepts raw codes and QR uris', () => {
    expect(parsePairingInput(' 123456 ')).toBe('123456');
    expect(parsePairingInput(pairingUri('654321'))).toBe('654321');
    expect(parsePairingInput('tarry://pair?x=1&code=111222')).toBe('111222');
    expect(parsePairingInput('12345')).toBeNull();
    expect(parsePairingInput('https://evil.test/?code=123456')).toBeNull();
  });
});

describe('devices api', () => {
  it('registerCore generates a key, stores it, registers the public key and binds the device id', async () => {
    const keyStore = memoryKeyStore(null);
    const fake = fakeSupabase((c) => ({ data: device({ id: 'new-dev', public_key: (op(c, 'args')?.[0] as { p_public_key: string }).p_public_key }) }));
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    const d = await api.registerCore({ name: 'Mac mini', platform: 'macos' });
    const args = op(fake.calls[0] as Call, 'args')?.[0] as Record<string, string>;
    expect(args).toMatchObject({ p_device_name: 'Mac mini', p_platform: 'macos', p_device_type: 'pc' });
    expect(keyStore.record).toMatchObject({ deviceId: 'new-dev', publicKey: args.p_public_key });
    expect(d.id).toBe('new-dev');
    // stored secret key matches the registered public key
    expect(verifyMessage('x', signMessage('x', keyStore.record!.secretKey), args.p_public_key!)).toBe(true);
  });

  it('registerCore restores the previous key when registration fails', async () => {
    const keyStore = registeredKeyStore('old');
    const before = keyStore.record;
    const fake = fakeSupabase(() => ({ error: { message: 'core_device_exists' } }));
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    await expect(api.registerCore({ name: 'x', platform: 'macos' })).rejects.toMatchObject({ code: 'core_device_exists' });
    expect(keyStore.record).toBe(before);
  });

  it('claimPairingCode validates the code, then claims through the pair-device function', async () => {
    const keyStore = memoryKeyStore(null);
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: { device: device({ id: 'm1', is_core: false, type: 'mobile' }) } } : { data: null }));
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    await expect(api.claimPairingCode({ code: 'abc', name: 'iPhone', deviceType: 'mobile', platform: 'ios' })).rejects.toMatchObject({
      code: 'invalid_pairing_code',
    });
    expect(fake.calls).toHaveLength(0);
    await api.claimPairingCode({ code: pairingUri('123456'), name: 'iPhone', deviceType: 'mobile', platform: 'ios' });
    const inv = fake.calls[0] as Call;
    expect(inv).toMatchObject({ kind: 'invoke', name: 'pair-device' });
    expect((op(inv, 'opts')?.[0] as { body: Record<string, string> }).body).toMatchObject({
      code: '123456',
      device_type: 'mobile',
      platform: 'ios',
      device_name: 'iPhone',
      public_key: keyStore.record?.publicKey,
    });
    expect(keyStore.record?.deviceId).toBe('m1');
    expect(fake.calls.some((c) => c.name === 'bind_device_session')).toBe(true);
  });

  it('claims with a key the device already holds (a PC whose key lives in the OS keychain) and leaves the key store alone', async () => {
    const keyStore = memoryKeyStore(null);
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: { device: device({ id: 'pc2', is_core: false, type: 'pc' }) } } : { data: null }));
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    const d = await api.claimPairingCode({ code: '123456', name: 'MacBook', deviceType: 'pc', platform: 'macos', publicKey: 'PUB-FROM-KEYCHAIN' });
    expect(d.id).toBe('pc2');
    expect((op(fake.calls[0] as Call, 'opts')?.[0] as { body: Record<string, string> }).body).toMatchObject({
      code: '123456',
      device_type: 'pc',
      platform: 'macos',
      public_key: 'PUB-FROM-KEYCHAIN',
    });
    expect(keyStore.record).toBeNull();
  });

  it('falls back to the RPC only when the pair-device function is not reachable', async () => {
    const fake = fakeSupabase((c) => {
      if (c.kind === 'invoke') return { error: { name: 'FunctionsFetchError', message: 'Failed to send a request' } };
      return { data: device({ id: 'm2', is_core: false, type: 'mobile' }) };
    });
    const api = createDevicesApi(makeCtx(fake, { keyStore: memoryKeyStore(null) }));
    const d = await api.claimPairingCode({ code: '123456', name: 'x', deviceType: 'mobile', platform: 'ios' });
    expect(d.id).toBe('m2');
    expect(fake.calls.some((c) => c.kind === 'rpc' && c.name === 'claim_pairing_code')).toBe(true);
  });

  it('does NOT fall back when the function rejects the code (rate limit / wrong code)', async () => {
    const body = JSON.stringify({ error: 'too_many_attempts', message: 'slow down', retry_after_seconds: 600 });
    const fake = fakeSupabase((c) =>
      c.kind === 'invoke' ? { error: { name: 'FunctionsHttpError', message: 'non-2xx', context: new Response(body, { status: 429 }) } } : { data: null },
    );
    const api = createDevicesApi(makeCtx(fake, { keyStore: memoryKeyStore(null) }));
    const err = await api.claimPairingCode({ code: '123456', name: 'x', deviceType: 'mobile', platform: 'ios' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'too_many_attempts', details: { retry_after_seconds: 600 } });
    expect(fake.calls.some((c) => c.kind === 'rpc')).toBe(false);
  });

  it('maps pairing errors to stable codes', async () => {
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { error: { name: 'FunctionsFetchError', message: 'x' } } : { error: { message: 'pairing_code_expired' } }));
    const api = createDevicesApi(makeCtx(fake, { keyStore: memoryKeyStore(null) }));
    await expect(api.claimPairingCode({ code: '123456', name: 'x', deviceType: 'mobile', platform: 'ios' })).rejects.toMatchObject({
      code: 'pairing_code_expired',
    });
  });

  it('createPairingCode returns the code with a QR uri', async () => {
    const fake = fakeSupabase(() => ({ data: { id: 'p', code: '123456', expires_at: 'x' } }));
    const api = createDevicesApi(makeCtx(fake));
    expect(await api.createPairingCode()).toMatchObject({ code: '123456', uri: 'tarry://pair?code=123456' });
  });

  it('list hides revoked devices by default; revoke and heartbeat use RPCs', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    const api = createDevicesApi(makeCtx(fake, { keyStore: registeredKeyStore('dev-7') }));
    await api.list();
    expect(op(fake.calls[0] as Call, 'is')).toEqual(['revoked_at', null]);
    await api.list({ includeRevoked: true });
    expect(op(fake.calls[1] as Call, 'is')).toBeUndefined();
    await api.revoke('d2').catch(() => undefined);
    expect(fake.calls[2]).toMatchObject({ kind: 'rpc', name: 'revoke_device' });
    await api.heartbeat().catch(() => undefined);
    expect(op(fake.calls[3] as Call, 'args')).toEqual([{ p_device_id: 'dev-7' }]);
  });

  it('forceReleaseCore releases the active core through the edge function', async () => {
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: { released: true, device_id: 'd1' } } : { data: [device()] }));
    const ctx = makeCtx(fake);
    const api = createDevicesApi(ctx);
    const auth = createAuthApi(ctx);
    const res = await api.forceReleaseCore(auth);
    expect(res).toEqual({ deviceId: 'd1' });
    const inv = fake.calls.find((c) => c.kind === 'invoke') as Call;
    expect(inv.name).toBe('force-release-core');
    expect((op(inv, 'opts')?.[0] as { body: unknown }).body).toEqual({ action: 'release', core_device_id: 'd1' });
  });

  it('forceReleaseCore surfaces the server re-auth requirement and a missing core', async () => {
    const body = JSON.stringify({ error: 'reauth_required', message: '다시 진행해주세요' });
    const fake = fakeSupabase((c) =>
      c.kind === 'invoke' ? { error: { name: 'FunctionsHttpError', message: 'x', context: new Response(body, { status: 403 }) } } : { data: [device()] },
    );
    await expect(createDevicesApi(makeCtx(fake)).forceReleaseCore()).rejects.toMatchObject({ code: 'reauth_required' });
    const none = fakeSupabase(() => ({ data: [] }));
    await expect(createDevicesApi(makeCtx(none)).forceReleaseCore()).rejects.toMatchObject({ code: 'no_core_device' });
  });
});

describe('auth api', () => {
  it('signUp reports when email confirmation is pending', async () => {
    const fake = fakeSupabase();
    fake.auth.signUp!.mockResolvedValue({ data: { user: { id: 'u' }, session: null }, error: null });
    const r = await createAuthApi(makeCtx(fake)).signUp('a@b.c', 'password1', { displayName: '피터' });
    expect(r.needsEmailConfirmation).toBe(true);
    expect(fake.auth.signUp).toHaveBeenCalledWith({
      email: 'a@b.c',
      password: 'password1',
      options: { emailRedirectTo: undefined, data: { display_name: '피터' } },
    });
  });

  it('wraps auth errors', async () => {
    const fake = fakeSupabase();
    fake.auth.signInWithPassword!.mockResolvedValue({ data: { session: null }, error: { message: 'Invalid login credentials' } });
    await expect(createAuthApi(makeCtx(fake)).signInWithPassword('a@b.c', 'x')).rejects.toMatchObject({ code: 'unknown' });
  });

  it('OTP: sendEmailOtp does not create users unless asked; verify returns the session', async () => {
    const fake = fakeSupabase();
    fake.auth.signInWithOtp!.mockResolvedValue({ error: null });
    fake.auth.verifyOtp!.mockResolvedValue({ data: { session: { user: { id: 'u' } } }, error: null });
    const auth = createAuthApi(makeCtx(fake));
    await auth.sendEmailOtp('a@b.c');
    expect(fake.auth.signInWithOtp!.mock.calls[0]![0].options.shouldCreateUser).toBe(false);
    await auth.sendEmailOtp('a@b.c', { createUser: true });
    expect(fake.auth.signInWithOtp!.mock.calls[1]![0].options.shouldCreateUser).toBe(true);
    expect((await auth.verifyEmailOtp('a@b.c', '123456')).user.id).toBe('u');
  });

  describe('startOAuth (Google / Apple)', () => {
    const tokens = { access_token: 'at', refresh_token: 'rt', user: { id: 'u' } };
    const setup = (enabled: boolean | null = true) => {
      const fake = fakeSupabase();
      fake.auth.setSession = vi.fn(async () => ({ data: { session: tokens }, error: null }));
      const flowAuth = {
        signInWithOAuth: vi.fn(async () => ({ data: { provider: 'google', url: 'https://p.supabase.co/auth/v1/authorize?provider=google' }, error: null })),
        exchangeCodeForSession: vi.fn(async () => ({ data: { session: tokens }, error: null })),
      };
      const oauth = {
        createFlowClient: vi.fn(() => ({ auth: flowAuth }) as never),
        providerEnabled: vi.fn(async () => enabled),
      };
      return { fake, flowAuth, oauth, auth: createAuthApi(makeCtx(fake, { oauth })) };
    };

    it('asks the throwaway client for the consent url, without redirecting by itself', async () => {
      const { auth, flowAuth, fake } = setup();
      const flow = await auth.startOAuth('google', { redirectTo: 'tarry://auth/callback' });
      expect(flow.url).toContain('provider=google');
      expect(flowAuth.signInWithOAuth).toHaveBeenCalledWith({
        provider: 'google',
        options: { redirectTo: 'tarry://auth/callback', skipBrowserRedirect: true },
      });
      // nothing touches the saved session until the browser comes back
      expect(fake.auth.setSession).not.toHaveBeenCalled();
    });

    it('complete redeems the code on the throwaway client, then moves the session to the main one', async () => {
      const { auth, flowAuth, fake } = setup();
      const flow = await auth.startOAuth('apple', { redirectTo: 'tarry://auth/callback' });
      const session = await flow.complete('tarry://auth/callback?code=abc-123');
      expect(flowAuth.exchangeCodeForSession).toHaveBeenCalledWith('abc-123');
      expect(fake.auth.setSession).toHaveBeenCalledWith({ access_token: 'at', refresh_token: 'rt' });
      expect(session.user.id).toBe('u');
    });

    it('stops before the browser when the project has the provider switched off', async () => {
      const { auth, oauth } = setup(false);
      await expect(auth.startOAuth('apple', { redirectTo: 'tarry://auth/callback' })).rejects.toMatchObject({ code: 'provider_disabled' });
      expect(oauth.createFlowClient).not.toHaveBeenCalled();
    });

    it('goes ahead when the provider list could not be read', async () => {
      const { auth } = setup(null);
      await expect(auth.startOAuth('google', { redirectTo: 'tarry://auth/callback' })).resolves.toMatchObject({ url: expect.any(String) });
    });

    it('a refusal at the provider is its own code; other failures keep their text', async () => {
      const { auth, flowAuth } = setup();
      const flow = await auth.startOAuth('google', { redirectTo: 'tarry://auth/callback' });
      await expect(flow.complete('tarry://auth/callback?error=access_denied&error_description=User+denied+access')).rejects.toMatchObject({
        code: 'oauth_cancelled',
      });
      await expect(flow.complete('tarry://auth/callback?error=server_error&error_description=Unable+to+exchange+external+code')).rejects.toMatchObject({
        code: 'unknown',
        message: 'Unable to exchange external code',
      });
      await expect(flow.complete('tarry://auth/callback')).rejects.toMatchObject({ code: 'validation' });
      expect(flowAuth.exchangeCodeForSession).not.toHaveBeenCalled();
    });

    it('a failed exchange never reaches the saved session', async () => {
      const { auth, flowAuth, fake } = setup();
      flowAuth.exchangeCodeForSession.mockResolvedValueOnce({ data: { session: null }, error: { message: 'invalid flow state' } } as never);
      const flow = await auth.startOAuth('google', { redirectTo: 'tarry://auth/callback' });
      await expect(flow.complete('tarry://auth/callback?code=x')).rejects.toMatchObject({ code: 'unknown' });
      expect(fake.auth.setSession).not.toHaveBeenCalled();
    });

    it('needs a project url', async () => {
      await expect(createAuthApi(makeCtx(fakeSupabase())).startOAuth('google', { redirectTo: 'tarry://x' })).rejects.toMatchObject({ code: 'unsupported' });
    });

    it('callbackParams reads the query and the fragment of an app link', () => {
      expect(callbackParams('tarry://auth/callback?code=a%2Fb&state=1#access_token=t&x')).toEqual({ code: 'a/b', state: '1', access_token: 't', x: '' });
      expect(callbackParams('tarry://auth/callback')).toEqual({});
      expect(callbackParams('tarry://auth/callback#error_description=Bad+%ZZ')).toEqual({ error_description: 'Bad+%ZZ' });
    });
  });

  const fnBody = (action: string, ctx: Call | undefined) => (op(ctx as Call, 'opts')?.[0] as { body: Record<string, unknown> }).body;

  it('re-auth runs the 2-step edge function flow and mirrors its state', async () => {
    let now = 1_000_000;
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: { ok: true } } : undefined));
    const auth = createAuthApi(makeCtx(fake, { now: () => now }));
    await auth.startReauth({ password: 'pw' });
    expect(fake.calls[0]).toMatchObject({ kind: 'invoke', name: 'force-release-core' });
    expect(fnBody('', fake.calls[0])).toEqual({ action: 'verify_password', password: 'pw' });
    expect(auth.getReauthProof()).toEqual({ passwordVerifiedAt: now, otpVerifiedAt: null });
    now += 1000;
    const proof = await auth.completeReauth({ code: ' 123456 ' });
    expect(fnBody('', fake.calls[1])).toEqual({ action: 'verify_otp', otp: '123456' });
    expect(proof).toEqual({ passwordVerifiedAt: 1_000_000, otpVerifiedAt: now });
    expect(fake.auth.signInWithPassword).not.toHaveBeenCalled(); // never replaces the session
    now = 1_000_000 + REAUTH_VALID_MS;
    expect(auth.getReauthProof()).not.toBeNull();
    now += 1;
    expect(auth.getReauthProof()).toBeNull();
  });

  it('a wrong password or code maps to stable codes without recording state', async () => {
    const err = (code: string, status: number) => ({
      error: { name: 'FunctionsHttpError', message: 'x', context: new Response(JSON.stringify({ error: code, message: code }), { status }) },
    });
    const fake = fakeSupabase(() => err('invalid_password', 401));
    const auth = createAuthApi(makeCtx(fake));
    await expect(auth.startReauth({ password: 'nope' })).rejects.toMatchObject({ code: 'invalid_password' });
    expect(auth.getReauthProof()).toBeNull();
    const fake2 = fakeSupabase(() => err('invalid_otp', 401));
    await expect(createAuthApi(makeCtx(fake2)).completeReauth({ code: '000000' })).rejects.toMatchObject({ code: 'invalid_otp' });
  });

  it('signOut clears the re-auth proof', async () => {
    const fake = fakeSupabase();
    const auth = createAuthApi(makeCtx(fakeSupabase((c) => (c.kind === 'invoke' ? { data: {} } : undefined))));
    await auth.completeReauth({ code: '123456' });
    expect(auth.getReauthProof()).not.toBeNull();
    await auth.signOut().catch(() => undefined);
    expect(auth.getReauthProof()).toBeNull();
    void vi;
  });
});

describe('deriveAiEnabled', () => {
  const ts = '2026-12-05T00:00:00Z';
  const core = device();
  it.each([
    [undefined, null, null],
    [undefined, true, true],
    [undefined, false, false],
    [[], true, false],
    [[core], false, true],
    [[{ ...core, revoked_at: ts }], true, false],
    [[{ ...core, is_core: false }], true, false],
  ] as const)('deriveAiEnabled(%j, %j) is %j', (devices, remembered, want) => {
    expect(deriveAiEnabled(devices, remembered)).toBe(want);
  });
});

describe('self registration', () => {
  const phone = { type: 'mobile', name: 'iPhone', platform: 'ios' } as const;

  /** A devices table behind the fake: selects honour the id / user_id / revoked_at filters. */
  function server(initial: Device[] = [], over: { userId?: () => string; rpcError?: string; queryError?: string } = {}) {
    const rows = [...initial];
    const fake = fakeSupabase((c) => {
      if (c.kind === 'from' && c.name === 'devices') {
        if (over.queryError) return { error: { message: over.queryError } };
        const eqs = c.ops.filter((o) => o.m === 'eq').map((o) => o.a as [keyof Device, unknown]);
        return { data: rows.find((r) => r.revoked_at === null && eqs.every(([k, v]) => r[k] === v)) ?? null };
      }
      if (c.name === 'register_this_device') {
        if (over.rpcError) return { error: { message: over.rpcError } };
        const args = op(c, 'args')?.[0] as { p_public_key: string; p_device_type: 'pc' | 'mobile' };
        const row = device({
          id: `new-${rows.length + 1}`,
          user_id: over.userId?.() ?? 'user-1',
          type: args.p_device_type,
          is_core: false,
          public_key: args.p_public_key,
        });
        rows.push(row);
        return { data: row };
      }
      return undefined;
    });
    return { fake, rows, rpcs: () => fake.calls.filter((c) => c.kind === 'rpc' && c.name === 'register_this_device') };
  }

  it('registers once, then reuses the stored device', async () => {
    const keyStore = memoryKeyStore(null);
    const { fake, rpcs } = server();
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    const first = await api.ensureRegistered(phone);
    expect(first.created).toBe(true);
    expect(op(rpcs()[0]!, 'args')?.[0]).toEqual({
      p_device_type: 'mobile',
      p_device_name: 'iPhone',
      p_platform: 'ios',
      p_public_key: keyStore.record?.publicKey,
    });
    const second = await api.ensureRegistered(phone);
    expect(second).toEqual({ device: first.device, created: false });
    expect(rpcs()).toHaveLength(1);
    expect(fake.calls.at(-1)).toMatchObject({ kind: 'rpc', name: 'bind_device_session' });
  });

  it('two calls at once share one RPC', async () => {
    const { fake, rpcs } = server();
    const api = createDevicesApi(makeCtx(fake, { keyStore: memoryKeyStore(null) }));
    const [a, b] = await Promise.all([api.ensureRegistered(phone), api.ensureRegistered(phone)]);
    expect(a).toEqual(b);
    expect(rpcs()).toHaveLength(1);
  });

  it('after an account switch the stored device of the previous account is not reused', async () => {
    const keyStore = registeredKeyStore('theirs');
    const oldKey = keyStore.record!.publicKey;
    const { fake, rpcs } = server([device({ id: 'theirs', user_id: 'user-1' })], { userId: () => 'user-2' });
    const api = createDevicesApi(makeCtx(fake, { keyStore, userId: async () => 'user-2' }));
    const res = await api.ensureRegistered(phone);
    expect(res).toMatchObject({ created: true, device: { user_id: 'user-2' } });
    expect(res.device.id).not.toBe('theirs');
    expect(keyStore.record?.deviceId).toBe(res.device.id);
    expect(keyStore.record?.publicKey).not.toBe(oldKey);
    expect(rpcs()).toHaveLength(1);
  });

  it('a call for another account does not join a registration in flight', async () => {
    let user = 'user-1';
    const { fake, rpcs } = server([], { userId: () => user });
    const api = createDevicesApi(makeCtx(fake, { keyStore: memoryKeyStore(null), userId: async () => user }));
    const a = api.ensureRegistered(phone);
    await Promise.resolve();
    await Promise.resolve();
    const aDropped = expect(a).rejects.toMatchObject({ code: 'not_authenticated' });
    user = 'user-2';
    const b = api.ensureRegistered(phone);
    await expect(b).resolves.toMatchObject({ created: true, device: { user_id: 'user-2' } });
    await aDropped;
    expect(rpcs()).toHaveLength(2);
  });

  it('does not register a second device when the stored one cannot be checked (offline)', async () => {
    const keyStore = registeredKeyStore('d1');
    const before = keyStore.record;
    const { fake, rpcs } = server([device()], { queryError: 'Failed to fetch' });
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    await expect(api.ensureRegistered(phone)).rejects.toBeDefined();
    expect(rpcs()).toHaveLength(0);
    expect(keyStore.record).toBe(before);
    // a failure is not cached
    await expect(api.ensureRegistered(phone)).rejects.toBeDefined();
    expect(fake.calls.filter((c) => c.name === 'devices')).toHaveLength(2);
  });

  it('with a public key (PC) sends it and leaves the key store alone; a given device id is bound, not re-registered', async () => {
    const keyStore = memoryKeyStore(null);
    const set = vi.spyOn(keyStore, 'setDeviceKey');
    const { fake, rpcs } = server();
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    const pc = { type: 'pc', name: 'Mac', platform: 'macos', publicKey: 'pk', deviceId: null } as const;
    const first = await api.ensureRegistered(pc);
    expect((op(rpcs()[0]!, 'args')?.[0] as { p_public_key: string }).p_public_key).toBe('pk');
    const again = await api.ensureRegistered({ ...pc, deviceId: first.device.id });
    expect(again.created).toBe(false);
    expect(rpcs()).toHaveLength(1);
    expect(op(fake.calls.at(-1)!, 'args')).toEqual([{ p_device_id: first.device.id }]);
    expect(set).not.toHaveBeenCalled();
  });

  it('restores the previous key when the RPC fails and keeps the server code', async () => {
    for (const code of ['device_limit_reached', 'device_revoked']) {
      const keyStore = registeredKeyStore('gone');
      const before = keyStore.record;
      const { fake } = server([], { rpcError: code });
      const api = createDevicesApi(makeCtx(fake, { keyStore }));
      await expect(api.ensureRegistered(phone)).rejects.toMatchObject({ name: 'TarryError', code });
      expect(keyStore.record).toBe(before);
    }
  });

  describe('two accounts registering over one key store', () => {
    /** RPC replies are released by hand so that the order of completion is fixed. */
    function overlapping() {
      let user = 'user-1';
      const release: Record<string, (r: { data?: Device; error?: { message: string } }) => void> = {};
      const fake = fakeSupabase((c) => {
        if (c.name !== 'register_this_device') return { data: null };
        const name = (op(c, 'args')?.[0] as { p_device_name: string }).p_device_name;
        return new Promise((resolve) => (release[name] = resolve));
      });
      const keyStore = registeredKeyStore('old');
      const old = keyStore.record;
      const api = createDevicesApi(makeCtx(fake, { keyStore, userId: async () => user }));
      const sent = (name: string) => vi.waitFor(() => expect(release[name]).toBeDefined());
      return { api, keyStore, old, release, sent, switchTo: (u: string) => (user = u) };
    }

    for (const outcome of ['succeeds', 'fails']) {
      it(`the previous account's registration ${outcome} last and leaves the new key alone`, async () => {
        const { api, keyStore, release, sent, switchTo } = overlapping();
        const a = api.ensureRegistered({ ...phone, name: 'A' });
        const aFailed = expect(a).rejects.toMatchObject({ name: 'TarryError' });
        await sent('A');
        switchTo('user-2');
        const b = api.ensureRegistered({ ...phone, name: 'B' });
        await sent('B');
        release['B']!({ data: device({ id: 'dev-b', user_id: 'user-2' }) });
        await b;
        const mine = keyStore.record;
        release['A']!(outcome === 'succeeds' ? { data: device({ id: 'dev-a' }) } : { error: { message: 'boom' } });
        await aFailed;
        expect(keyStore.record).toBe(mine);
        expect(mine?.deviceId).toBe('dev-b');
      });
    }

    it('drops a result that arrives after the account changed, also for a PC key', async () => {
      const { api, keyStore, old, release, sent, switchTo } = overlapping();
      const a = api.ensureRegistered({ ...phone, name: 'A', publicKey: 'pk' });
      const dropped = expect(a).rejects.toMatchObject({ code: 'not_authenticated' });
      await sent('A');
      switchTo('user-2');
      release['A']!({ data: device({ id: 'dev-a' }) });
      await dropped;
      expect(keyStore.record).toBe(old);
    });
  });

  it('signOutDevice surfaces server errors', async () => {
    for (const code of ['device_not_found', 'not_authenticated']) {
      const api = createDevicesApi(makeCtx(fakeSupabase(() => ({ error: { message: code } }))));
      await expect(api.signOutDevice('d1')).rejects.toMatchObject({ name: 'TarryError', code });
    }
  });

  it('setCore and signOutDevice call their RPCs and throw TarryError', async () => {
    const fake = fakeSupabase(() => ({ data: device() }));
    const api = createDevicesApi(makeCtx(fake));
    await api.setCore('d1', true);
    await api.signOutDevice('d1');
    expect(fake.calls.map((c) => [c.name, op(c, 'args')?.[0]])).toEqual([
      ['set_core', { p_device_id: 'd1', p_on: true }],
      ['sign_out_device', { p_device_id: 'd1' }],
    ]);
    const bad = createDevicesApi(makeCtx(fakeSupabase(() => ({ error: { message: 'core_device_exists' } }))));
    await expect(bad.setCore('d1', true)).rejects.toMatchObject({ name: 'TarryError', code: 'core_device_exists' });
  });
});
