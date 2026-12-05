import type { Authenticate } from '../_shared/auth.ts';
import { HttpError, json, readJson, requireMethod, str, withErrors } from '../_shared/http.ts';
import { mintRelayToken, RELAY_TOKEN_TTL_SECONDS } from '../_shared/relay-token.ts';
import { assertEntitled, type SubscriptionState } from '../_shared/subscription.ts';

export interface DeviceRow {
  id: string;
  user_id: string;
  revoked_at: string | null;
}

export interface RelayTokenDeps {
  authenticate: Authenticate;
  loadDevice: (userId: string, deviceId: string) => Promise<DeviceRow | null>;
  loadSubscription: (userId: string) => Promise<SubscriptionState>;
  secret: () => string;
  now?: () => number;
}

/**
 * POST { device_id } -> { token, expires_at, expires_in }
 * Only an active (non-revoked) device of the caller gets a token, and only while the subscription is entitled
 * (file sharing and memory backup are the relay's only features, SUB-4).
 */
export function createHandler(deps: RelayTokenDeps) {
  return withErrors(async (req) => {
    requireMethod(req, 'POST');
    const user = await deps.authenticate(req);
    const body = await readJson(req);
    const deviceId = str(body.device_id);
    if (!deviceId) throw new HttpError(400, 'device_id_required', 'device_id is required');

    const device = await deps.loadDevice(user.id, deviceId);
    if (!device || device.user_id !== user.id) throw new HttpError(404, 'device_not_found', 'unknown device');
    if (device.revoked_at) throw new HttpError(403, 'device_revoked', 'this device was released');

    assertEntitled(await deps.loadSubscription(user.id), 'file_share');

    const now = deps.now?.() ?? Date.now();
    const { token, claims } = await mintRelayToken({ user_id: user.id, device_id: device.id }, deps.secret(), now);
    return json({
      token,
      expires_at: new Date(claims.exp * 1000).toISOString(),
      expires_in: RELAY_TOKEN_TTL_SECONDS,
    });
  });
}
