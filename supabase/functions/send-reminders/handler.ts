import { requireServiceRole } from '../_shared/auth.ts';
import type { Broadcaster } from '../_shared/broadcast.ts';
import { buildReminderMessage, type DueNotification } from '../_shared/reminder-text.ts';
import { isPushToken, type PushMessage, type PushResult } from '../_shared/push.ts';
import { json, requireMethod, withErrors } from '../_shared/http.ts';

export interface MobileDevice {
  id: string;
  user_id: string;
  push_token: string | null;
}

export interface SendRemindersDeps {
  serviceRoleKey: () => string;
  /** atomically claims notifications due within [now-late, now+early] (SQL claim_due_notifications) */
  claim: () => Promise<DueNotification[]>;
  /** hands a claimed notification back for retry (no channel accepted it) */
  release: (notificationId: string) => Promise<void>;
  /** active mobile devices with a push token for these users */
  mobileDevices: (userIds: string[]) => Promise<MobileDevice[]>;
  clearPushToken: (deviceId: string) => Promise<void>;
  broadcast: Broadcaster;
  /** one result per message, in order; never rejects (see makePushSender) */
  sendPush: (messages: PushMessage[]) => Promise<PushResult[]>;
  now?: () => number;
}

export interface SendSummary {
  claimed: number;
  broadcasted: number;
  pushed: number;
  released: number;
  invalidTokens: number;
}

/**
 * Called by pg_cron through `public.invoke_send_reminders()` every minute (service role bearer).
 *
 * Idempotency: `claim` stamps sent_at inside the database transaction (FOR UPDATE SKIP LOCKED), so overlapping or
 * repeated invocations never deliver the same notification twice. Skipped (NOTI-9) and stale rows are never claimed.
 * Delivery: PC (and any open client) gets the realtime broadcast event `notification` on `user:{uid}`;
 * phones get a push from Apple or Firebase (older builds: Expo), chosen by the shape of their token.
 * A notification no channel accepted is released and retried on the next run
 * while it is still inside the lateness window.
 */
export function createHandler(deps: SendRemindersDeps) {
  return withErrors(async (req) => {
    requireMethod(req, 'POST');
    requireServiceRole(req, deps.serviceRoleKey());
    return json(await run(deps, deps.now?.() ?? Date.now()));
  });
}

export async function run(deps: SendRemindersDeps, now: number): Promise<SendSummary> {
  const due = await deps.claim();
  const summary: SendSummary = { claimed: due.length, broadcasted: 0, pushed: 0, released: 0, invalidTokens: 0 };
  if (due.length === 0) return summary;

  const devices = await deps.mobileDevices([...new Set(due.map((n) => n.user_id))]);
  const devicesByUser = new Map<string, MobileDevice[]>();
  for (const d of devices) {
    if (!isPushToken(d.push_token)) continue;
    devicesByUser.set(d.user_id, [...(devicesByUser.get(d.user_id) ?? []), d]);
  }

  // realtime first (PC + open apps), collecting push messages as we go
  const pushMessages: { n: DueNotification; device: MobileDevice; message: PushMessage }[] = [];
  const delivered = new Set<string>();
  const hadTransientFailure = new Set<string>();

  for (const n of due) {
    const text = buildReminderMessage(n, now);
    const payload = {
      notification_id: n.id,
      target_type: n.target_type,
      target_id: n.target_id,
      title: text.title,
      body: text.body,
      fire_at: n.fire_at,
      offset_min: n.offset_min,
    };
    if (await deps.broadcast(n.user_id, 'notification', payload)) {
      summary.broadcasted++;
      delivered.add(n.id);
    } else {
      hadTransientFailure.add(n.id);
    }
    for (const device of devicesByUser.get(n.user_id) ?? []) {
      pushMessages.push({
        n,
        device,
        message: {
          to: device.push_token!,
          title: text.title,
          body: text.body,
          data: { notification_id: n.id, target_type: n.target_type, target_id: n.target_id },
          collapseId: n.id,
        },
      });
    }
  }

  if (pushMessages.length > 0) {
    const results = await deps.sendPush(pushMessages.map((p) => p.message));
    const invalid = new Set<string>();
    results.forEach((r, i) => {
      const { n, device } = pushMessages[i];
      if (r.ok) {
        summary.pushed++;
        delivered.add(n.id);
      } else if (r.deviceNotRegistered) {
        invalid.add(device.id);
      } else if (r.transient) {
        hadTransientFailure.add(n.id);
      } else {
        console.warn(`push to device ${device.id} rejected: ${r.error}`);
      }
    });
    for (const id of invalid) {
      await deps.clearPushToken(id).catch((e) => console.warn('clear push token failed', e));
      summary.invalidTokens++;
    }
  }

  // nothing accepted it and a retry could help: give it back
  for (const n of due) {
    if (!delivered.has(n.id) && hadTransientFailure.has(n.id)) {
      await deps.release(n.id).catch((e) => console.error('release failed', e));
      summary.released++;
    }
  }
  return summary;
}
