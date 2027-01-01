import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { focusManager } from '@tanstack/react-query';
import { qk } from '@tarry/client/react';
import { isRetainedTransfer, type FileTransfer } from '@tarry/shared';
import { useClientRuntime, usePorts } from '@/data/provider';
import { useStore } from '@/data/hooks';
import { queryStore } from '@/data/queryStore';
import { receiveTransfer } from './fileTransfer';
import { isDocOrImage } from './openAttachment';
import { receiving } from './receiving';
import { createPresenceBeat } from './presence';
import { registerForPush, retryOwedUnregister, unregisterPush } from './push';

/** Kept files stay on the server until opened; of the rest only what a phone can show is fetched. */
export function shouldAutoReceive(t: Pick<FileTransfer, 'expires_at' | 'file_name' | 'mime_type'>): boolean {
  return !isRetainedTransfer(t) && isDocOrImage(t.file_name ?? '', t.mime_type);
}

/**
 * Background duties of the real (non-mock) data layer, mounted once under the toast provider:
 *  - app foreground/background -> query focus + token auto refresh
 *  - this phone registers itself after sign-in, and again on the way to the front if that did not work
 *  - this phone's push token (`apns:` / `fcm:`) -> `devices.push_token` once this phone has its device id
 *  - signed out and back in front: an unregistration that did not get through is tried again
 *  - a sign of life every 30 s while the app is in front, so the PC's device list can show this phone as online
 *  - incoming file transfers -> pictures and documents are downloaded, stored in app documents and ACKed, and the
 *    top banner offers to open them; other files, and files kept on the server, wait until the user asks for them
 */
export function ClientEffects() {
  const runtime = useClientRuntime();
  if (!runtime) return null;
  return <Effects />;
}

function Effects() {
  const runtime = useClientRuntime();
  const ports = usePorts();
  const devices = useStore(ports.devices.state);
  const auth = useStore(ports.auth.state);
  const userId = auth.session?.userId ?? null;
  const signedOut = auth.status === 'signedOut';
  const thisDeviceId = devices.thisDeviceId;
  const pushedFor = useRef<string | null>(null);
  // whether this sign-in has already had its registration after a late unregistration
  const renewed = useRef(false);
  const handled = useRef(new Set<string>());

  // foreground / background
  useEffect(() => {
    if (!runtime) return;
    const { client } = runtime;
    const apply = (state: string) => {
      focusManager.setFocused(state === 'active');
      if (state === 'active') void client.supabase.auth.startAutoRefresh();
      else void client.supabase.auth.stopAutoRefresh();
    };
    apply(AppState.currentState ?? 'active');
    const sub = AppState.addEventListener('change', apply);
    return () => sub.remove();
  }, [runtime]);

  // register after sign-in; a failed or refused attempt is repeated when the app comes to the front
  useEffect(() => {
    if (!userId) return;
    void ports.devices.ensureRegistered();
    const sub = AppState.addEventListener('change', (state) => {
      const { registration } = ports.devices.state.getSnapshot();
      if (state === 'active' && (registration === 'failed' || registration === 'limit')) void ports.devices.ensureRegistered();
    });
    return () => sub.remove();
  }, [userId, ports]);

  // sign of life while the app is in front
  useEffect(() => {
    if (!runtime || !thisDeviceId) return;
    const { client } = runtime;
    const presence = createPresenceBeat(() => client.devices.heartbeat());
    const apply = (state: string) => presence.set(state === 'active');
    apply(AppState.currentState ?? 'active');
    const sub = AppState.addEventListener('change', apply);
    return () => {
      sub.remove();
      presence.set(false);
    };
  }, [runtime, thisDeviceId]);

  // push token
  useEffect(() => {
    // signing out clears the token on the server: the next sign-in saves it again
    if (!userId) {
      pushedFor.current = null;
      renewed.current = false;
    }
    if (!userId || !thisDeviceId || pushedFor.current === thisDeviceId) return;
    pushedFor.current = thisDeviceId;
    const save = async (): Promise<void> => {
      const res = await registerForPush();
      if (res.status === 'granted') await ports.devices.updatePushToken(res.token).catch(() => undefined);
      else if (__DEV__) console.log('[push] not registered:', res.status === 'unavailable' ? res.reason : 'permission denied');
      if (!res.late) return;
      // an unregistration that was still running may just have deleted the token saved above
      await res.late;
      // signed out meanwhile: that sign-out only joined the one already running, so ask again
      if (!ports.auth.state.getSnapshot().session) return unregisterPush();
      // once per sign-in: a phone whose unregistrations keep running long must not go on registering
      if (renewed.current) return;
      renewed.current = true;
      await save();
    };
    void save();
  }, [userId, thisDeviceId, ports]);

  // signed out: an unregistration that did not get through (Android needs a network) is tried again in front
  useEffect(() => {
    if (!signedOut) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void retryOwedUnregister();
    });
    return () => sub.remove();
  }, [signedOut]);

  // incoming transfers
  useEffect(() => {
    if (!runtime?.relay || !runtime.fileKey || !thisDeviceId) return;
    const { client, queryClient, relay, fileKey } = runtime;
    const store = queryStore<FileTransfer[]>(queryClient, { queryKey: [...qk.files, 'list'], queryFn: () => client.files.listTransfers() });
    let busy = false;
    const process = async () => {
      if (busy) return;
      busy = true;
      try {
        const now = Date.now();
        const pending = (store.getSnapshot().data ?? []).filter(
          (t) =>
            t.target_device_ids.includes(thisDeviceId) &&
            !t.acked_device_ids.includes(thisDeviceId) &&
            Date.parse(t.expires_at) > now &&
            !handled.current.has(t.id),
        );
        for (const t of pending) {
          handled.current.add(t.id);
          // An installer, an archive or a video is for the PC, and a kept file can be fetched any time: neither is
          // fetched here unless the user opens it. Not ACKed either, so it stays on the relay for that.
          if (!shouldAutoReceive(t)) continue;
          try {
            const file = await receiveTransfer(relay, t, fileKey);
            // the end is told at the top, where the progress was
            receiving.notify({ kind: 'done', name: file.name, uri: file.uri });
          } catch (e) {
            receiving.notify({ kind: 'failed', undecryptable: e instanceof Error && e.message === 'undecryptable' });
          }
        }
      } finally {
        busy = false;
      }
    };
    const off = store.subscribe(() => void process());
    void process();
    return off;
  }, [runtime, thisDeviceId]);

  return null;
}
