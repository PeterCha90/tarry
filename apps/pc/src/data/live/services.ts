/**
 * Background services of the signed-in PC:
 *  - reminder notifications (realtime `notification` broadcast + a 24 h catch-up of what fired while
 *    this PC was offline, de-duplicated by the notification ids shown on this device),
 *  - incoming file transfers (auto-download to ~/Downloads/Tarry, then ACK; see `incomingFileAction`).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { TarryClient as Sdk } from '@tarry/client';
import { isRetainedTransfer, userChannel, type FileTransfer, type StorageFile } from '@tarry/shared';
import { t as tr } from '../../i18n';
import { remainingText } from '../../i18n/sharedText';
import type { NativeApi } from '../../native/bridge';
import type { EncryptedRelay } from './relay';
import type { SettingsStore } from './platform';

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

/**
 * What to do with an incoming transfer. Kept files stay on the server until someone opens them; only the Core
 * keeps a quiet copy, because the wiki and the 보관소 search read local files.
 */
export function incomingFileAction(t: Pick<FileTransfer, 'expires_at'>, isCoreHere: boolean): 'skip' | 'keep_copy' | 'download' {
  if (!isRetainedTransfer(t)) return 'download';
  return isCoreHere ? 'keep_copy' : 'skip';
}

export interface ServicesDeps {
  sdk: Sdk;
  native: NativeApi;
  settings: SettingsStore;
  supabaseUrl: string;
  anonKey: string;
  getDeviceId(): string | null;
  /** This PC is the Core (false while the devices are not known). */
  isCoreHere?(): boolean;
  relay: EncryptedRelay | null;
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
}

export function createServices(deps: ServicesDeps): Services {
  const { sdk, native, settings } = deps;
  const now = deps.now ?? Date.now;
  const shown = new ShownNotifications(settings);
  let notifyClient: SupabaseClient | null = null;
  let offHub: (() => void) | null = null;
  let running = false;
  const inFlight = new Set<string>();
  // one pass over the restore requests at a time; a call that arrives meanwhile asks for one more pass
  let restorePass: Promise<number> | null = null;
  let restoreAgain = false;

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
    for (const t of transfers) {
      if (!t.target_device_ids.includes(deviceId) || t.acked_device_ids.includes(deviceId)) continue;
      if (Date.parse(t.expires_at) <= now()) continue;
      if (inFlight.has(t.id)) continue;
      const action = incomingFileAction(t, deps.isCoreHere?.() ?? false);
      if (action === 'skip') continue;
      const quiet = action === 'keep_copy';
      inFlight.add(t.id);
      try {
        const file = await relay.fetchFile(t.id, { size: t.size, ...(t.file_name ? { name: t.file_name } : {}), ...(quiet ? { quiet } : {}) });
        const name = t.file_name ?? file.fileName ?? `tarry-${t.id.slice(0, 8)}`;
        if (!quiet) await native.saveDownload(name, file.bytes); // FILE-2: store locally first ...
        await native.saveAttachment(t.id, name, file.bytes); // ... also where the agent and the chat read it from ...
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
    return saved;
  }

  /**
   * The relay keeps 저장소 files until they are deleted; this answers old phone app versions that still ask for a
   * restore (`restore_requested_at`). Upload the copy this PC kept as a new transfer and point the entry at it. A file
   * this PC has no copy of is left alone: the request stays for a PC that has one.
   */
  function answerRestoreRequests(): Promise<number> {
    if (restorePass) {
      restoreAgain = true;
      return restorePass;
    }
    restorePass = restoreOnce().finally(() => {
      restorePass = null;
      if (restoreAgain) {
        restoreAgain = false;
        void answerRestoreRequests();
      }
    });
    return restorePass;
  }

  async function restoreOnce(): Promise<number> {
    if (!deps.relay) return 0;
    let files: StorageFile[];
    try {
      files = await sdk.storage.listFiles();
    } catch {
      return 0;
    }
    let done = 0;
    for (const f of files) {
      if (!f.restore_requested_at) continue;
      try {
        const copy = await native.readAttachment(f.transfer_id).catch(() => null);
        if (!copy) continue;
        const { transferId } = await sdk.files.send({ data: copy.bytes, fileName: f.file_name, ...(f.mime_type ? { mimeType: f.mime_type } : {}), retain: true });
        // the copy is looked up by transfer id: keep it under the new one as well, for the next time
        await native.saveAttachment(transferId, f.file_name, copy.bytes);
        await sdk.storage.completeRestore(f.id, transferId);
        done++;
      } catch {
        /* tried again on the next change, reconnect or start */
      }
    }
    if (done > 0) deps.onRestored?.();
    return done;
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

  return {
    catchUpNotifications,
    sweepIncomingFiles,
    answerRestoreRequests,

    async start(userId) {
      if (running) return;
      running = true;
      openNotifyChannel(userId);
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
          void answerRestoreRequests();
        },
      });
      void catchUpNotifications();
      void sweepIncomingFiles();
      void answerRestoreRequests();
    },

    async stop() {
      running = false;
      offHub?.();
      offHub = null;
      if (notifyClient) {
        await notifyClient.removeAllChannels().catch(() => undefined);
        notifyClient = null;
      }
    },
  };
}

