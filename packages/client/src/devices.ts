import { generateKeyPair, isCoreOnline, type Device, type DevicePlatform, type DeviceType, type PairingCode } from '@tarry/shared';
import type { AuthApi } from './auth.js';
import { TarryError, toTarryError, unwrap } from './errors.js';
import type { ClientContext, DeviceKeyRecord } from './types.js';

export type CoreState = 'none' | 'online' | 'offline';

export interface CoreStatus {
  core: Device | null;
  state: CoreState;
  online: boolean;
  lastSeenAt: string | null;
}

/** Heartbeat rule (PRD 4.4, ARCHITECTURE): core is online when `last_seen_at` is within 90 s. */
export function deriveCoreStatus(devices: readonly Device[], now: number = Date.now()): CoreStatus {
  const core = devices.find((d) => d.is_core && d.revoked_at === null) ?? null;
  if (!core) return { core: null, state: 'none', online: false, lastSeenAt: null };
  const online = isCoreOnline(core.last_seen_at, now);
  return { core, state: online ? 'online' : 'offline', online, lastSeenAt: core.last_seen_at };
}

/** `tarry://pair?code=123456`: the string the Core PC renders as a QR code. */
export function pairingUri(code: string): string {
  return `tarry://pair?code=${encodeURIComponent(code)}`;
}

/** Extracts the 6 digit code from a scanned QR payload or a manually typed code. */
export function parsePairingInput(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{6}$/.test(trimmed)) return trimmed;
  const m = /^tarry:\/\/pair\?(?:.*&)?code=(\d{6})(?:&.*)?$/.exec(trimmed);
  return m ? (m[1] as string) : null;
}

export interface RegisterCoreInput {
  name: string;
  platform: DevicePlatform;
}

export interface ClaimPairingInput {
  code: string;
  name: string;
  deviceType: DeviceType;
  platform: DevicePlatform;
}

export interface DevicesApi {
  /** Registers this PC as the Core Device (RPC `register_device`); generates + stores the Ed25519 key. */
  registerCore(input: RegisterCoreInput): Promise<Device>;
  /** Core PC: creates a 5-minute, single-use 6-digit pairing code (RPC `create_pairing_code`). */
  createPairingCode(): Promise<PairingCode & { uri: string }>;
  /** Other device: claims a pairing code (RPC `claim_pairing_code`); generates + stores the Ed25519 key. */
  claimPairingCode(input: ClaimPairingInput): Promise<Device>;
  list(opts?: { includeRevoked?: boolean }): Promise<Device[]>;
  getCore(): Promise<CoreStatus>;
  /** The device record of THIS install (via keyStore.deviceId), or null when not registered. */
  getThisDevice(): Promise<Device | null>;
  /** Un-link a device (RPC `revoke_device`). */
  revoke(deviceId: string): Promise<Device>;
  /** Force release of a dead Core PC (edge function `force-release-core`); needs a fresh re-auth proof. */
  forceReleaseCore(auth: AuthApi): Promise<void>;
  /** Marks THIS device as alive (RPC `heartbeat`). */
  heartbeat(): Promise<string>;
  /** Updates the allowed mutable columns of one device. */
  update(
    deviceId: string,
    patch: Partial<Pick<Device, 'name' | 'push_token' | 'memory_enabled' | 'memory_status'>>,
  ): Promise<Device>;
}

export function createDevicesApi(ctx: ClientContext): DevicesApi {
  const { supabase, keyStore } = ctx;

  /** Generate a key pair, persist it, run `register`, then bind the device id. Restores the old key on failure. */
  async function withNewKey(register: (publicKey: string) => Promise<Device>): Promise<Device> {
    const previous = await keyStore.getDeviceKey();
    const kp = generateKeyPair();
    const pending: DeviceKeyRecord = { deviceId: null, secretKey: kp.secretKey, publicKey: kp.publicKey };
    await keyStore.setDeviceKey(pending);
    try {
      const device = await register(kp.publicKey);
      await keyStore.setDeviceKey({ ...pending, deviceId: device.id });
      return device;
    } catch (e) {
      if (previous) await keyStore.setDeviceKey(previous);
      throw e;
    }
  }

  const list: DevicesApi['list'] = async (opts) => {
    let q = supabase.from('devices').select('*').order('created_at', { ascending: true });
    if (!opts?.includeRevoked) q = q.is('revoked_at', null);
    return unwrap(await q) as unknown as Device[];
  };

  const getCore = async (): Promise<CoreStatus> => deriveCoreStatus(await list(), ctx.now());

  return {
    registerCore: (input) =>
      withNewKey(async (publicKey) =>
        unwrap(
          await supabase.rpc('register_device', {
            p_device_name: input.name,
            p_platform: input.platform,
            p_public_key: publicKey,
            p_device_type: 'pc',
          }),
        ) as unknown as Device,
      ),

    async createPairingCode() {
      const row = unwrap(await supabase.rpc('create_pairing_code', {})) as unknown as PairingCode;
      return { ...row, uri: pairingUri(row.code) };
    },

    claimPairingCode(input) {
      const code = parsePairingInput(input.code);
      if (!code) return Promise.reject(new TarryError('invalid_pairing_code', 'pairing code must be 6 digits'));
      return withNewKey(async (publicKey) =>
        unwrap(
          await supabase.rpc('claim_pairing_code', {
            p_code: code,
            p_device_name: input.name,
            p_device_type: input.deviceType,
            p_platform: input.platform,
            p_public_key: publicKey,
          }),
        ) as unknown as Device,
      );
    },

    list,

    getCore,

    async getThisDevice() {
      const key = await keyStore.getDeviceKey();
      if (!key?.deviceId) return null;
      const { data, error } = await supabase.from('devices').select('*').eq('id', key.deviceId).maybeSingle();
      if (error) throw toTarryError(error);
      return (data as unknown as Device | null) ?? null;
    },

    async revoke(deviceId) {
      return unwrap(await supabase.rpc('revoke_device', { p_device_id: deviceId })) as unknown as Device;
    },

    async forceReleaseCore(auth) {
      const proof = auth.getReauthProof();
      if (!proof) throw new TarryError('reauth_required');
      const status = await getCore();
      if (!status.core) throw new TarryError('no_core_device');
      const { error } = await supabase.functions.invoke('force-release-core', {
        body: { device_id: status.core.id, reauth_at: new Date(proof.completedAt).toISOString() },
      });
      if (error) throw toTarryError(error);
      auth.clearReauthProof();
    },

    async heartbeat() {
      const key = await keyStore.getDeviceKey();
      if (!key?.deviceId) throw new TarryError('device_not_registered');
      return unwrap(await supabase.rpc('heartbeat', { p_device_id: key.deviceId })) as string;
    },

    async update(deviceId, patch) {
      const res = await supabase.from('devices').update(patch).eq('id', deviceId).select('*').single();
      return unwrap(res) as unknown as Device;
    },
  };
}
