// One push message, three ways out. `devices.push_token` says which one by its shape:
//   apns:<hex device token>      iPhone, sent straight to Apple (apns.ts)
//   fcm:<registration token>     Android, sent straight to Firebase (fcm.ts)
//   ExponentPushToken[...]       an older build that registered through Expo's push service (expo.ts)

import { type ExpoMessage, isExpoPushToken } from './expo.ts';

/** Android channel the phone creates at startup (`REMINDER_CHANNEL_ID` in the mobile app). */
export const REMINDER_CHANNEL_ID = 'reminders';

export interface PushMessage {
  /** the stored token, scheme prefix included */
  to: string;
  title: string;
  body: string;
  /** reaches the app as the notification's `data` (what a tap routes on) */
  data?: Record<string, unknown>;
  /** a later message with the same id replaces the earlier one instead of stacking */
  collapseId?: string;
}

export interface PushResult {
  ok: boolean;
  /** the provider says this token is dead: the device row must drop it */
  deviceNotRegistered: boolean;
  /** the request itself failed (network / 429 / 5xx): worth retrying later */
  transient: boolean;
  error?: string;
}

export type PushProvider = 'expo' | 'apns' | 'fcm';
export type ProviderSender = (messages: PushMessage[]) => Promise<PushResult[]>;

export function pushProvider(token: string | null | undefined): PushProvider | null {
  if (!token) return null;
  if (token.startsWith('apns:') && token.length > 5) return 'apns';
  if (token.startsWith('fcm:') && token.length > 4) return 'fcm';
  return isExpoPushToken(token) ? 'expo' : null;
}

export function isPushToken(token: string | null | undefined): token is string {
  return pushProvider(token) !== null;
}

/** The provider's own token, without our scheme prefix. */
export function nativeToken(token: string): string {
  return token.slice(token.indexOf(':') + 1);
}

export function toExpoMessage(m: PushMessage): ExpoMessage {
  return {
    to: m.to,
    title: m.title,
    body: m.body,
    sound: 'default',
    priority: 'high',
    channelId: REMINDER_CHANNEL_ID,
    ...(m.data ? { data: m.data } : {}),
  };
}

const failed = (error: string, transient: boolean): PushResult => ({ ok: false, deviceNotRegistered: false, transient, error });

/**
 * Splits messages by provider and returns one result per message, in the order given. A provider that is not
 * configured (its secrets are missing) or that throws fails only its own messages: the others still go out.
 */
export function makePushSender(senders: Partial<Record<PushProvider, ProviderSender>>): ProviderSender {
  return async (messages) => {
    const results = new Array<PushResult>(messages.length);
    const byProvider = new Map<PushProvider, number[]>();
    messages.forEach((m, i) => {
      const provider = pushProvider(m.to);
      if (!provider) results[i] = failed('unknown push token', false);
      else byProvider.set(provider, [...(byProvider.get(provider) ?? []), i]);
    });
    await Promise.all([...byProvider].map(async ([provider, indexes]) => {
      const send = senders[provider];
      let out: PushResult[];
      if (!send) {
        out = indexes.map(() => failed(`${provider} push is not configured`, false));
      } else {
        try {
          out = await send(indexes.map((i) => messages[i]));
        } catch (e) {
          out = indexes.map(() => failed(String(e), true));
        }
      }
      indexes.forEach((index, k) => {
        results[index] = out[k] ?? failed(`${provider} returned no result`, true);
      });
    }));
    return results;
  };
}
