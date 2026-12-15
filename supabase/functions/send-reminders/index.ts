import { adminClient } from '../_shared/auth.ts';
import { makeBroadcaster } from '../_shared/broadcast.ts';
import { env, requireEnv } from '../_shared/env.ts';
import { apnsConfigFromEnv, sendApns } from '../_shared/apns.ts';
import { sendExpoPush } from '../_shared/expo.ts';
import { fcmAccountFromEnv, sendFcm } from '../_shared/fcm.ts';
import { makePushSender, toExpoMessage } from '../_shared/push.ts';
import { HttpError } from '../_shared/http.ts';
import type { DueNotification } from '../_shared/reminder-text.ts';
import { createHandler } from './handler.ts';

const admin = adminClient();

/** Notifications later than this after their fire time are dropped instead of delivered (override per deployment). */
const LATE_MINUTES = Number(env('REMINDER_MAX_LATE_MINUTES') ?? '10');

// Push providers. Each is optional: without its secrets that kind of phone is skipped and logged, and the realtime
// broadcast (PC, open apps) still goes out.
//   iPhone:  APNS_KEY_P8 (contents of the .p8 key), APNS_KEY_ID, APNS_TEAM_ID, optional APNS_TOPIC
//   Android: FCM_SERVICE_ACCOUNT (the Firebase service account key file, JSON)
const apns = apnsConfigFromEnv(env);
const fcm = fcmAccountFromEnv(env('FCM_SERVICE_ACCOUNT'));

Deno.serve(createHandler({
  serviceRoleKey: () => requireEnv('SUPABASE_SERVICE_ROLE_KEY'),

  claim: async () => {
    const { data, error } = await admin.rpc('claim_due_notifications', {
      p_early: '1 minute',
      p_late: `${LATE_MINUTES} minutes`,
      p_limit: 200,
    });
    if (error) throw new HttpError(500, 'claim_failed', error.message);
    return (data ?? []) as DueNotification[];
  },
  release: async (id) => {
    const { error } = await admin.rpc('release_notification', { p_id: id });
    if (error) throw new Error(error.message);
  },
  mobileDevices: async (userIds) => {
    const { data, error } = await admin
      .from('devices')
      .select('id,user_id,push_token')
      .in('user_id', userIds)
      .eq('type', 'mobile')
      .is('revoked_at', null)
      .not('push_token', 'is', null);
    if (error) throw new HttpError(500, 'device_lookup_failed', error.message);
    return data ?? [];
  },
  clearPushToken: async (deviceId) => {
    const { error } = await admin.from('devices').update({ push_token: null }).eq('id', deviceId);
    if (error) throw new Error(error.message);
  },
  broadcast: makeBroadcaster(),
  sendPush: makePushSender({
    expo: (messages) => sendExpoPush(messages.map(toExpoMessage), { accessToken: env('EXPO_ACCESS_TOKEN') }),
    ...(apns ? { apns: (messages) => sendApns(messages, apns) } : {}),
    ...(fcm ? { fcm: (messages) => sendFcm(messages, fcm) } : {}),
  }),
}));
