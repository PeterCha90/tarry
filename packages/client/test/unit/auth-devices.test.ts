import { describe, expect, it, vi } from 'vitest';
import { verifyMessage, signMessage, type Device } from '@tarry/shared';
import { createAuthApi, REAUTH_VALID_MS } from '../../src/auth.js';
import { createDevicesApi, deriveCoreStatus, parsePairingInput, pairingUri } from '../../src/devices.js';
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

  it('claimPairingCode validates the code, then claims', async () => {
    const keyStore = memoryKeyStore(null);
    const fake = fakeSupabase(() => ({ data: device({ id: 'm1', is_core: false, type: 'mobile' }) }));
    const api = createDevicesApi(makeCtx(fake, { keyStore }));
    await expect(api.claimPairingCode({ code: 'abc', name: 'iPhone', deviceType: 'mobile', platform: 'ios' })).rejects.toMatchObject({
      code: 'invalid_pairing_code',
    });
    expect(fake.calls).toHaveLength(0);
    await api.claimPairingCode({ code: pairingUri('123456'), name: 'iPhone', deviceType: 'mobile', platform: 'ios' });
    expect(op(fake.calls[0] as Call, 'args')?.[0]).toMatchObject({ p_code: '123456', p_device_type: 'mobile', p_platform: 'ios' });
    expect(keyStore.record?.deviceId).toBe('m1');
  });

  it('maps pairing errors to stable codes', async () => {
    const fake = fakeSupabase(() => ({ error: { message: 'pairing_code_expired' } }));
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

  it('forceReleaseCore needs a fresh re-auth proof, then calls the edge function', async () => {
    const fake = fakeSupabase((c) => (c.kind === 'invoke' ? { data: {} } : { data: [device()] }));
    const ctx = makeCtx(fake);
    const api = createDevicesApi(ctx);
    const auth = createAuthApi(ctx);
    await expect(api.forceReleaseCore(auth)).rejects.toMatchObject({ code: 'reauth_required' });
    fake.auth.verifyOtp!.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    await auth.completeReauth({ email: 'a@b.c', code: '123456' });
    await api.forceReleaseCore(auth);
    const inv = fake.calls.find((c) => c.kind === 'invoke') as Call;
    expect(inv.name).toBe('force-release-core');
    expect((op(inv, 'opts')?.[0] as { body: { device_id: string } }).body.device_id).toBe('d1');
    expect(auth.getReauthProof()).toBeNull(); // single use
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

  it('re-auth: password check, emailed code, proof expires', async () => {
    let now = 1_000_000;
    const fake = fakeSupabase();
    fake.auth.signInWithPassword!.mockResolvedValue({ data: { session: { user: { id: 'u' } } }, error: null });
    fake.auth.signInWithOtp!.mockResolvedValue({ error: null });
    fake.auth.verifyOtp!.mockResolvedValue({ data: { session: { user: { id: 'u' } } }, error: null });
    const auth = createAuthApi(makeCtx(fake, { now: () => now }));
    await auth.startReauth({ email: 'a@b.c', password: 'pw' });
    expect(fake.auth.signInWithPassword).toHaveBeenCalled();
    expect(fake.auth.signInWithOtp).toHaveBeenCalled();
    expect(auth.getReauthProof()).toBeNull();
    const proof = await auth.completeReauth({ email: 'a@b.c', code: '123456' });
    expect(auth.getReauthProof()).toEqual(proof);
    now += REAUTH_VALID_MS + 1;
    expect(auth.getReauthProof()).toBeNull();
  });

  it('a wrong password stops the re-auth before any email is sent', async () => {
    const fake = fakeSupabase();
    fake.auth.signInWithPassword!.mockResolvedValue({ data: {}, error: { message: 'bad' } });
    const auth = createAuthApi(makeCtx(fake));
    await expect(auth.startReauth({ email: 'a@b.c', password: 'nope' })).rejects.toBeDefined();
    expect(fake.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('signOut clears the re-auth proof', async () => {
    const fake = fakeSupabase();
    fake.auth.verifyOtp!.mockResolvedValue({ data: { session: { user: { id: 'u' } } }, error: null });
    const auth = createAuthApi(makeCtx(fake));
    await auth.completeReauth({ email: 'a', code: '1' });
    await auth.signOut();
    expect(auth.getReauthProof()).toBeNull();
    void vi;
  });
});
