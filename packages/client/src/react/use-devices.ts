import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { deriveCoreStatus, type ClaimPairingInput, type CoreStatus, type RegisterCoreInput } from '../devices.js';
import { type Device, type SharedState } from '@tarry/shared';
import { qk } from './keys.js';
import { useTarryClient } from './provider.js';

export function useDevices(opts?: { includeRevoked?: boolean }) {
  const client = useTarryClient();
  const includeRevoked = opts?.includeRevoked ?? false;
  return useQuery({
    queryKey: [...qk.deviceList, includeRevoked],
    queryFn: () => client.devices.list({ includeRevoked }),
  });
}

export interface UseCoreStatus extends CoreStatus {
  loading: boolean;
  /** Shared state broadcast by the runtime (engines, current engine, queue length, memory status). */
  shared: SharedState;
}

/**
 * Core Device online state. Online = `last_seen_at` within 90 s (re-evaluated every 15 s and whenever the
 * `devices` row changes), plus the runtime's shared state (available engines, queue length, memory).
 */
export function useCoreStatus(): UseCoreStatus {
  const client = useTarryClient();
  const devices = useDevices();
  const [now, setNow] = useState(() => client.ctx.now());
  useEffect(() => {
    const t = setInterval(() => setNow(client.ctx.now()), 15_000);
    return () => clearInterval(t);
  }, [client]);
  const live = useSyncExternalStore(client.live.subscribe, client.live.getSnapshot, client.live.getSnapshot);
  const status = useMemo(() => deriveCoreStatus((devices.data ?? []) as Device[], now), [devices.data, now]);
  return { ...status, loading: devices.isPending, shared: live.shared };
}

export function useThisDevice() {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.thisDevice, queryFn: () => client.devices.getThisDevice() });
}

export function useRegisterCore() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterCoreInput) => client.devices.registerCore(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.devices }),
  });
}

export function useCreatePairingCode() {
  const client = useTarryClient();
  return useMutation({ mutationFn: () => client.devices.createPairingCode() });
}

export function useClaimPairingCode() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ClaimPairingInput) => client.devices.claimPairingCode(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.devices }),
  });
}

export function useRevokeDevice() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (deviceId: string) => client.devices.revoke(deviceId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.devices }),
  });
}

/** Force release needs a fresh re-auth: `client.auth.startReauth` -> `completeReauth`, then call this. */
export function useForceReleaseCore() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => client.devices.forceReleaseCore(client.auth),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.devices }),
  });
}

