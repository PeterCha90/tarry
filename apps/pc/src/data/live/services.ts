/**
 * Background services of the signed-in PC:
 *  - reminder notifications (realtime `notification` broadcast + a 24 h catch-up of what fired while
 *    this PC was offline, de-duplicated by the notification ids shown on this device),
 *  - incoming file transfers (auto-download to ~/Downloads/Tarry, then ACK; a file sent again is only kept),
 *  - files the devices keep for each other: answering requests for copies this PC holds, asking for note pictures.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createRestoreResponder, isRestoreTransfer, pickBulkRestore, storageFileOf, type TarryClient as Sdk } from '@tarry/client';
import { sealedSize } from '@tarry/relay/client';
import { userChannel, type FileTransfer, type StorageFile } from '@tarry/shared';
import { t as tr } from '../../i18n';
import { remainingText } from '../../i18n/sharedText';
import type { NativeApi } from '../../native/bridge';
import type { EncryptedRelay } from './relay';
import { createCopies, type Copies } from './copies';
import { safeStorage, type SettingsStore } from './platform';

export const NOTIFICATION_EVENT = 'notification';
export const CATCH_UP_WINDOW_MS = 24 * 3_600_000;
const MAX_REMEMBERED_IDS = 500;

export interface ReminderPayload {
  notification_id: string;
  target_type: 'todo' | 'event';
  target_id: string;
  title: string;
  body: string;
  fire_at?: string;
  offset_min?: number;
}

export function parseReminderPayload(raw: unknown): ReminderPayload | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.notification_id !== 'string' || typeof r.title !== 'string' || typeof r.body !== 'string') return null;
  return {
    notification_id: r.notification_id,
    target_type: r.target_type === 'event' ? 'event' : 'todo',
    target_id: typeof r.target_id === 'string' ? r.target_id : '',
    title: r.title,
    body: r.body,
    ...(typeof r.fire_at === 'string' ? { fire_at: r.fire_at } : {}),
    ...(typeof r.offset_min === 'number' ? { offset_min: r.offset_min } : {}),
  };
}

/** Remembers which notifications this device already showed (persisted in the PC settings). */
export class ShownNotifications {
  constructor(private readonly settings: SettingsStore) {}

  has(id: string): boolean {
    return this.settings.getSnapshot().shownNotificationIds.includes(id);
  }

  /** Marks `id` as shown; false when it already was (so callers skip the duplicate). */
  claim(id: string): boolean {
    const cur = this.settings.getSnapshot().shownNotificationIds;
    if (cur.includes(id)) return false;
    this.settings.patch({ shownNotificationIds: [...cur, id].slice(-MAX_REMEMBERED_IDS) });
    return true;
  }
}

export interface NotificationRow {
  id: string;
  fire_at: string;
  sent_at: string | null;
  skipped: boolean;
  reminders: { target_type: 'todo' | 'event'; target_id: string; offset_min: number } | null;
}

/** Pure part of the catch-up: rows -> what still has to be shown (oldest first). */
export function pickCatchUp(rows: readonly NotificationRow[], shown: (id: string) => boolean, now: number, windowMs = CATCH_UP_WINDOW_MS): NotificationRow[] {
  return rows
    .filter((r) => !r.skipped && r.sent_at !== null && r.reminders !== null)
    .filter((r) => now - Date.parse(r.sent_at as string) <= windowMs)
    .filter((r) => !shown(r.id))
    .sort((a, b) => Date.parse(a.fire_at) - Date.parse(b.fire_at));
}

/** Text for a missed reminder (the moment it fired is long past, so say when the item is due). */
export function missedReminderText(title: string | null, kind: 'due' | 'start', targetAt: string | null, now: number): { title: string; body: string } {
  const body = targetAt ? remainingText(Date.parse(targetAt) - now, kind) : kind === 'due' ? tr('notify.dueSoon') : tr('notify.eventSoon');
  return { title: title?.trim() || (kind === 'due' ? 'Todo' : tr('notify.event')), body };
}

export interface ServicesDeps {
  sdk: Sdk;
  native: NativeApi;
  settings: SettingsStore;
  supabaseUrl: string;
  anonKey: string;
  getDeviceId(): string | null;
  relay: EncryptedRelay | null;
  /** Shared with the live client, so that both know which copies this PC holds. */
  copies?: Copies;
  /** Called on start and on every reconnect, for work that waits for the server. */
  onConnected?: () => void;
  /** Called after this PC uploaded a 저장소 file again, so the file list can be read anew. */
  onRestored?: () => void;
  /** Tests inject a fake client for the notification channel. */
  notifyClient?: SupabaseClient;
  now?: () => number;
}

export interface Services {
  /** Start for the signed-in user (idempotent). */
  start(userId: string): Promise<void>;
  stop(): Promise<void>;
  catchUpNotifications(): Promise<number>;
  sweepIncomingFiles(): Promise<number>;
  /** Uploads again every 저장소 file another device asked for that this PC still has a copy of. Resolves to how many. */
  answerRestoreRequests(): Promise<number>;
  /** Asks the other devices for the note pictures this PC lacks, once per user and app run. Resolves to how many. */
  requestMissingPictures(): Promise<number>;
}

export function createServices(deps: ServicesDeps): Services {
  const { sdk, native, settings } = deps;
  const now = deps.now ?? Date.now;
  const shown = new ShownNotifications(settings);
  let notifyClient: SupabaseClient | null = null;
  let offHub: (() => void) | null = null;
  let running = false;
  const inFlight = new Set<string>();
  const copies = deps.copies ?? createCopies(native, safeStorage());
  let userId: string | null = null;
  /** Users whose missing note pictures were asked for in this app run. */
  const askedFor = new Set<string>();

  /** Set by a change of the files: the next read of the list marks what this PC holds, whether or not AI is on. */
  let catchUpDue = false;

  const responder = createRestoreResponder({
    // also read again before every upload, which is no reason to catch up
    async listFiles() {
      const files = await sdk.storage.listFiles();
      if (catchUpDue) {
        catchUpDue = false;
        await copies.catchUp(files);
      }
      return files;
    },
    readCopy: async (file) => (await copies.read(file))?.bytes ?? null,
    async upload(file, bytes, signal) {
      const sent = await sdk.files.send({ data: bytes, fileName: file.file_name, ...(file.mime_type ? { mimeType: file.mime_type } : {}), retain: true, signal });
      return sent.transferId;
    },
    async keepCopy(transferId, file, bytes) {
      const before = await copies.heldId(file);
      if (before) await copies.keep(before);
      // the copy under the old id is still there: a failed save must not hold back the answer
      await copies.save(transferId, file.file_name, bytes, file.id).catch(() => undefined);
    },
    complete: (id, transferId) => sdk.storage.completeRestore(id, transferId),
    remove: async (transferId) => deps.relay?.deleteFile(transferId),
    sealedSize,
  });

  async function show(title: string, body: string, id: string): Promise<boolean> {
    if (!shown.claim(id)) return false;
    await native.notify(title, body).catch(() => undefined);
    return true;
  }

  async function catchUpNotifications(): Promise<number> {
    const since = new Date(now() - CATCH_UP_WINDOW_MS).toISOString();
    const { data, error } = await sdk.supabase
      .from('notifications')
      .select('id, fire_at, sent_at, skipped, reminders(target_type, target_id, offset_min)')
      .eq('skipped', false)
      .not('sent_at', 'is', null)
      .gte('sent_at', since)
      .order('fire_at', { ascending: true })
      .limit(100);
    if (error) return 0;
    const rows = (data ?? []) as unknown as NotificationRow[];
    const todo = pickCatchUp(rows, (id) => shown.has(id), now());
    let n = 0;
    for (const row of todo) {
      const r = row.reminders;
      if (!r) continue;
      let title: string | null = null;
      let targetAt: string | null = null;
      if (r.target_type === 'todo') {
        const t = await sdk.todos.get(r.target_id).catch(() => null);
        title = t?.title ?? null;
        targetAt = t?.due_at ?? null;
      } else {
        const e = await sdk.calendar.get(r.target_id).catch(() => null);
        title = e?.title ?? null;
        targetAt = e?.start_at ?? null;
      }
      const text = missedReminderText(title, r.target_type === 'todo' ? 'due' : 'start', targetAt, now());
      if (await show(text.title, text.body, row.id)) n++;
    }
    return n;
  }

  async function sweepIncomingFiles(): Promise<number> {
    const deviceId = deps.getDeviceId();
    const relay = deps.relay;
    if (!deviceId || !relay) return 0;
    let transfers: FileTransfer[];
    try {
      transfers = await sdk.files.listTransfers();
    } catch {
      return 0;
    }
    let saved = 0;
    let files: StorageFile[] | null = null;
    for (const t of transfers) {
      if (!t.target_device_ids.includes(deviceId) || t.acked_device_ids.includes(deviceId)) continue;
      if (Date.parse(t.expires_at) <= now()) continue;
      if (inFlight.has(t.id)) continue;
      try {
        files ??= await sdk.storage.listFiles();
      } catch {
        // which file was sent again is not known: receive and acknowledge nothing until it is
        break;
      }
      // taken while the list was read
      if (inFlight.has(t.id)) continue;
      inFlight.add(t.id);
      // a file another device asked for is not a new one: no Downloads, no notification
      const quiet = isRestoreTransfer(t, files);
      const row = storageFileOf(t.id, files);
      try {
        const file = await relay.fetchFile(t.id, { size: t.size, ...(t.file_name ? { name: t.file_name } : {}), ...(quiet ? { quiet } : {}) });
        const name = t.file_name ?? file.fileName ?? `tarry-${t.id.slice(0, 8)}`;
        if (!quiet) await native.saveDownload(name, file.bytes); // FILE-2: store locally first ...
        await copies.save(t.id, name, file.bytes, row?.id); // ... also where the agent and the chat read it from ...
        await relay.ack(t.id, deviceId); // ... then acknowledge
        settings.patch({ receivedTransferIds: [...settings.getSnapshot().receivedTransferIds, t.id].slice(-MAX_REMEMBERED_IDS) });
        if (!quiet) await native.notify(tr('notify.fileReceived'), `${name} · Downloads/Tarry`).catch(() => undefined);
        saved++;
      } catch {
        /* retried on the next sweep (db change / reconnect / restart) */
      } finally {
        inFlight.delete(t.id);
      }
    }
    // a row may have moved to a transfer while it was being saved
    if (saved > 0) await sdk.storage.listFiles().then(copies.catchUp).catch(() => undefined);
    return saved;
  }

  async function answerRestoreRequests(): Promise<number> {
    if (!deps.relay) return 0;
    catchUpDue = true;
    // a list that cannot be read now is read again on the next change, reconnect or start
    const sent = await responder.run().catch(() => 0);
    if (sent > 0) deps.onRestored?.();
    return sent;
  }

  async function requestMissingPictures(): Promise<number> {
    const who = userId ?? '';
    if (!deps.relay || askedFor.has(who)) return 0;
    askedFor.add(who);
    try {
      const [noteFileIds, files, transfers] = await Promise.all([sdk.notepad.pictureFileIds(), sdk.storage.listFiles(), sdk.files.listTransfers()]);
      const ids = await pickBulkRestore({ noteFileIds, files, transfers, isHeld: async (f) => (await copies.heldId(f)) !== null, now: now() });
      if (ids.length > 0) await sdk.storage.requestRestores(ids);
      return ids.length;
    } catch {
      askedFor.delete(who);
      return 0;
    }
  }

  function openNotifyChannel(userId: string) {
    // The SDK's realtime hub owns `user:{uid}` and does not forward the `notification` broadcast, and a
    // channel topic can only be joined once per socket: use a second, broadcast-only client.
    notifyClient =
      deps.notifyClient ??
      createClient(deps.supabaseUrl, deps.anonKey, {
        accessToken: async () => (await sdk.supabase.auth.getSession()).data.session?.access_token ?? null,
        auth: { persistSession: false, autoRefreshToken: false },
      });
    const ch = notifyClient
      .channel(userChannel(userId), { config: { private: true } })
      .on('broadcast', { event: NOTIFICATION_EVENT }, (msg) => {
        const p = parseReminderPayload(msg.payload);
        if (p) void show(p.title, p.body, p.notification_id);
      });
    ch.subscribe();
  }

  async function stop(): Promise<void> {
    running = false;
    userId = null;
    responder.reset();
    offHub?.();
    offHub = null;
    // taken first: a start may open the next one while this one closes
    const closing = notifyClient;
    notifyClient = null;
    await closing?.removeAllChannels().catch(() => undefined);
  }

  return {
    catchUpNotifications,
    sweepIncomingFiles,
    answerRestoreRequests,
    requestMissingPictures,

    async start(id) {
      // another user without a sign-out in between
      if (running && id !== userId) await stop();
      if (running) return;
      running = true;
      userId = id;
      openNotifyChannel(id);
      let timer: ReturnType<typeof setTimeout> | null = null;
      const sweepSoon = () => {
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          void sweepIncomingFiles();
        }, 400);
      };
      offHub = sdk.realtime.addListener({
        onDbChange: (c) => {
          if (c.table === 'file_transfers') sweepSoon();
          if (c.table === 'storage_files') void answerRestoreRequests();
        },
        onSubscribed: () => {
          void catchUpNotifications();
          sweepSoon();
          responder.retry();
          void answerRestoreRequests();
          void requestMissingPictures();
          deps.onConnected?.();
        },
      });
      void catchUpNotifications();
      void sweepIncomingFiles();
      void answerRestoreRequests();
      void requestMissingPictures();
      deps.onConnected?.();
    },

    stop,
  };
}

