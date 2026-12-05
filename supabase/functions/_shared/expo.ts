// Expo Push API client (https://docs.expo.dev/push-notifications/sending-notifications/).
// Batches of at most 100 messages, one ticket per message in order.

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_BATCH_SIZE = 100;

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
  priority?: 'default' | 'normal' | 'high';
  channelId?: string;
  ttl?: number;
}

export type ExpoTicket =
  | { status: 'ok'; id?: string }
  | { status: 'error'; message?: string; details?: { error?: string } };

export interface ExpoResult {
  message: ExpoMessage;
  ok: boolean;
  /** Expo reported the token as no longer valid: the device must be cleaned up. */
  deviceNotRegistered: boolean;
  /** true when the request itself failed (network / 5xx / 429): worth retrying later. */
  transient: boolean;
  error?: string;
}

export function isExpoPushToken(token: string | null | undefined): token is string {
  return !!token && /^(Exponent|Expo)PushToken\[[^\]]+\]$/.test(token);
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function sendExpoPush(
  messages: ExpoMessage[],
  opts: { accessToken?: string; fetchImpl?: typeof fetch } = {},
): Promise<ExpoResult[]> {
  const doFetch = opts.fetchImpl ?? fetch;
  const results: ExpoResult[] = [];
  for (const batch of chunk(messages, EXPO_BATCH_SIZE)) {
    try {
      const res = await doFetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(opts.accessToken ? { Authorization: `Bearer ${opts.accessToken}` } : {}),
        },
        body: JSON.stringify(batch),
      });
      if (!res.ok) {
        const transient = res.status === 429 || res.status >= 500;
        await res.body?.cancel();
        for (const message of batch) {
          results.push({ message, ok: false, deviceNotRegistered: false, transient, error: `HTTP ${res.status}` });
        }
        continue;
      }
      const payload = await res.json() as { data?: ExpoTicket[] };
      const tickets = payload.data ?? [];
      batch.forEach((message, i) => {
        const t = tickets[i];
        if (t?.status === 'ok') {
          results.push({ message, ok: true, deviceNotRegistered: false, transient: false });
        } else {
          const code = t && t.status === 'error' ? t.details?.error : undefined;
          results.push({
            message,
            ok: false,
            deviceNotRegistered: code === 'DeviceNotRegistered',
            transient: code === 'MessageRateExceeded',
            error: (t && t.status === 'error' ? t.message : undefined) ?? 'missing ticket',
          });
        }
      });
    } catch (e) {
      for (const message of batch) {
        results.push({ message, ok: false, deviceNotRegistered: false, transient: true, error: String(e) });
      }
    }
  }
  return results;
}
