import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { focusManager } from '@tanstack/react-query';
import { qk } from '@tarry/client/react';
import type { FileTransfer } from '@tarry/shared';
import { useClientRuntime, usePorts } from '@/data/provider';
import { useStore } from '@/data/hooks';
import { queryStore } from '@/data/queryStore';
import { receiveTransfer } from './fileTransfer';
import { isDocOrImage } from './openAttachment';
import { receiving } from './receiving';
import { createPresenceBeat } from './presence';
import { registerForPush } from './push';

/**
 * Background duties of the real (non-mock) data layer, mounted once under the toast provider:
 *  - app foreground/background -> query focus + token auto refresh
 *  - this phone's push token (`apns:` / `fcm:`) -> `devices.push_token` once this phone is paired
 *  - a sign of life every 30 s while the app is in front, so the PC's device list can show this phone as online
 *  - incoming file transfers -> pictures and documents are downloaded, stored in app documents and ACKed, and the
 *    top banner offers to open them; other files wait until the user asks for them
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
  const thisDeviceId = devices.thisDeviceId;
  const pushedFor = useRef<string | null>(null);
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
    if (!thisDeviceId || pushedFor.current === thisDeviceId) return;
    pushedFor.current = thisDeviceId;
    void registerForPush().then(async (res) => {
      if (res.status === 'granted') await ports.devices.updatePushToken(res.token).catch(() => undefined);
      else if (__DEV__) console.log('[push] not registered:', res.status === 'unavailable' ? res.reason : 'permission denied');
    });
  }, [thisDeviceId, ports]);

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
          // An installer, an archive or a video is for the PC: it is not fetched here unless the user opens it and
          // asks for it. Not ACKed either, so it stays on the relay for that.
          if (!isDocOrImage(t.file_name ?? '', t.mime_type)) continue;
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
