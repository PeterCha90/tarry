import { generateKeyPair, isCoreOnline, type Device, type DevicePlatform, type DeviceType, type PairingCode } from '@tarry/shared';
import type { AuthApi } from './auth.js';
import { TarryError, toTarryError, unwrap } from './errors.js';
import { invokeFn } from './functions.js';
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
  /**
   * The public half of a key this device already holds outside the key store (the PC app: Rust keeps the private
   * key in the OS keychain). When given, no key pair is generated and the key store is not written; the caller
   * records the returned device id itself.
   */
  publicKey?: string;
}

export interface RegisterThisDeviceInput {
  type: DeviceType;
  name: string;
  platform: DevicePlatform;
  /** As in `ClaimPairingInput.publicKey`: no key is generated and the key store is not written. */
  publicKey?: string;
  /** The id this install recorded itself (PC); the key store's id is used otherwise. */
  deviceId?: string | null;
}

export interface RegisteredDevice {
  device: Device;
  /** false: the recorded device was still active, so nothing was registered. */
  created: boolean;
}

/** AI is on while the account has an active Core. `devices` undefined = not loaded; null = not known yet. */
export function deriveAiEnabled(devices: readonly Device[] | undefined, remembered: boolean | null): boolean | null {
  if (devices === undefined) return remembered;
  return devices.some((d) => d.is_core && d.revoked_at === null);
}

export interface DevicesApi {
  /**
   * Makes sure the signed-in account has a device row for this install (RPC `register_this_device`). Call after
   * sign-in. Throws without registering when the recorded device cannot be checked.
   */
  ensureRegistered(input: RegisterThisDeviceInput): Promise<RegisteredDevice>;
  /** Turns this account's AI on or off by promoting / demoting a PC (RPC `set_core`). */
  setCore(deviceId: string, on: boolean): Promise<Device>;
  /** Removes a device and ends its login session (RPC `sign_out_device`). */
  signOutDevice(deviceId: string): Promise<Device>;
  /** Registers this PC as the Core Device (RPC `register_device`); generates + stores the Ed25519 key. */
  registerCore(input: RegisterCoreInput): Promise<Device>;
  /** Core PC: creates a 5-minute, single-use 6-digit pairing code (RPC `create_pairing_code`). */
  createPairingCode(): Promise<PairingCode & { uri: string }>;
  /**
   * Other device: claims a pairing code; generates + stores the Ed25519 key. Goes through the rate-limited edge
   * function `pair-device` (5 failed claims / 10 min) and falls back to the RPC `claim_pairing_code` only when the
   * function is not deployed / reachable.
   */
  claimPairingCode(input: ClaimPairingInput): Promise<Device>;
  list(opts?: { includeRevoked?: boolean }): Promise<Device[]>;
  getCore(): Promise<CoreStatus>;
  /** The device record of THIS install (via keyStore.deviceId), or null when not registered. */
  getThisDevice(): Promise<Device | null>;
  /** Un-link a device (RPC `revoke_device`). */
  revoke(deviceId: string): Promise<Device>;
  /**
   * Force release of a dead Core PC (edge function `force-release-core` action `release`). Run
   * `auth.startReauth` + `auth.completeReauth` first; the server rejects with `reauth_required` otherwise.
   */
  forceReleaseCore(auth?: AuthApi): Promise<{ deviceId: string }>;
  /** Tells the server which auth session belongs to this device (RPC `bind_device_session`, best effort). */
  bindSession(): Promise<void>;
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
      await bindSession();
      return device;
    } catch (e) {
      // an overlapping registration (another account) may own the key store by now: leave its record alone
      if (previous && (await keyStore.getDeviceKey())?.publicKey === pending.publicKey) await keyStore.setDeviceKey(previous);
      throw e;
    }
  }

  const bindSession = async (): Promise<void> => {
    const key = await keyStore.getDeviceKey();
    if (key?.deviceId) await bindDevice(key.deviceId);
  };

  const bindDevice = async (deviceId: string): Promise<void> => {
    // rpc is not in the generated types of older schemas; failures must never block sign-in
    const rpc = supabase.rpc as unknown as (fn: string, args: object) => PromiseLike<{ error: unknown }>;
    await Promise.resolve(rpc.call(supabase, 'bind_device_session', { p_device_id: deviceId })).catch(() => undefined);
  };

  const list: DevicesApi['list'] = async (opts) => {
    let q = supabase.from('devices').select('*').order('created_at', { ascending: true });
    if (!opts?.includeRevoked) q = q.is('revoked_at', null);
    return unwrap(await q) as unknown as Device[];
  };

  const getCore = async (): Promise<CoreStatus> => deriveCoreStatus(await list(), ctx.now());

  async function register(userId: string, input: RegisterThisDeviceInput): Promise<RegisteredDevice> {
    const knownId = input.deviceId ?? (input.publicKey ? null : (await keyStore.getDeviceKey())?.deviceId);
    if (knownId) {
      // the user filter keeps a previous account's device id from being taken over
      const { data, error } = await supabase.from('devices').select('*').eq('id', knownId).eq('user_id', userId).is('revoked_at', null).maybeSingle();
      if (error) throw toTarryError(error);
      if (data) {
        await bindDevice(knownId);
        return { device: data as unknown as Device, created: false };
      }
    }
    const rpc = async (publicKey: string): Promise<Device> => {
      const device = unwrap(
        await supabase.rpc('register_this_device', {
          p_device_type: input.type,
          p_device_name: input.name,
          p_platform: input.platform,
          p_public_key: publicKey,
        }),
      ) as unknown as Device;
      // the account changed while waiting: its device must not be recorded under the new one
      if ((await ctx.userId()) !== userId) throw new TarryError('not_authenticated', 'account changed during registration');
      return device;
    };
    // `created` means the RPC ran; the server may have returned an existing row of this login session
    return { device: await (input.publicKey ? rpc(input.publicKey) : withNewKey(rpc)), created: true };
  }

  /** Registrations in flight, per account so that one account never receives another's device. */
  const registering = new Map<string, Promise<RegisteredDevice>>();

  return {
    async ensureRegistered(input) {
      const userId = await ctx.userId();
      let pending = registering.get(userId);
      if (!pending) {
        pending = register(userId, input).finally(() => registering.delete(userId));
        registering.set(userId, pending);
      }
      return pending;
    },

    async setCore(deviceId, on) {
      return unwrap(await supabase.rpc('set_core', { p_device_id: deviceId, p_on: on })) as unknown as Device;
    },

    async signOutDevice(deviceId) {
      return unwrap(await supabase.rpc('sign_out_device', { p_device_id: deviceId })) as unknown as Device;
    },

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
      const claim = async (publicKey: string): Promise<Device> => {
        try {
          const res = await invokeFn<{ device: Device }>(supabase, 'pair-device', {
            code,
            device_name: input.name,
            device_type: input.deviceType,
            platform: input.platform,
            public_key: publicKey,
          });
          return res.device;
        } catch (e) {
          if (!(e instanceof TarryError) || e.code !== 'function_unavailable') throw e;
          return unwrap(
            await supabase.rpc('claim_pairing_code', {
              p_code: code,
              p_device_name: input.name,
              p_device_type: input.deviceType,
              p_platform: input.platform,
              p_public_key: publicKey,
            }),
          ) as unknown as Device;
        }
      };
      return input.publicKey ? claim(input.publicKey) : withNewKey(claim);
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
      const status = await getCore();
      if (!status.core) throw new TarryError('no_core_device');
      const res = await invokeFn<{ released: boolean; device_id: string }>(supabase, 'force-release-core', {
        action: 'release',
        core_device_id: status.core.id,
      });
      auth?.clearReauthProof();
      return { deviceId: res.device_id ?? status.core.id };
    },

    bindSession,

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
