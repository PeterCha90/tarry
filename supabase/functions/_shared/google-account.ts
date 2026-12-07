// Connect / disconnect Google accounts (service role). Shared by google-oauth and delete-account.

import type { AdminClient } from './deps.ts';
import { decryptToken, encryptToken } from './crypto.ts';
import { requireEnv } from './env.ts';
import { HttpError } from './http.ts';
import { revokeToken } from './google.ts';
import { makeSyncContext } from './calendar-store.ts';
import { PRIMARY, stopAllWatches } from './calendar-sync-core.ts';

/** Refresh tokens are encrypted with AES-256-GCM, bound to the user id as additional authenticated data. */
export async function saveGoogleAccount(
  admin: AdminClient,
  userId: string,
  p: { refreshToken: string; email: string | null; grantedScopes?: string | null },
): Promise<void> {
  const encrypted = await encryptToken(p.refreshToken, requireEnv('TOKEN_ENCRYPTION_KEY'), userId);
  const { error } = await admin.from('google_accounts').upsert({
    user_id: userId,
    google_email: p.email,
    refresh_token: encrypted,
    calendar_id: PRIMARY,
    granted_scopes: p.grantedScopes ?? null,
    sync_token: null,
    channel_id: null,
    channel_resource_id: null,
    channel_expires_at: null,
    last_synced_at: null,
    sync_error: null,
    connected_at: new Date().toISOString(),
  });
  if (error) throw new HttpError(500, 'account_save_failed', error.message);

  // fresh grant: every calendar starts over (full pull, new channel); the user's selection is kept
  const reset = await admin.from('google_calendars').update({
    sync_token: null, channel_id: null, channel_resource_id: null, channel_expires_at: null,
    last_synced_at: null, sync_error: null,
  }).eq('user_id', userId);
  if (reset.error) throw new HttpError(500, 'account_save_failed', reset.error.message);
}

/** Stops the push channel, revokes the grant at Google and deletes the row. Each external step is best effort. */
export async function disconnectGoogle(admin: AdminClient, userId: string): Promise<void> {
  const ctx = makeSyncContext(admin);
  const account = await ctx.store.getAccount(userId);
  if (!account) return;
  await stopAllWatches(ctx, account).catch((e) => console.warn('stop channel failed', e));
  try {
    const refresh = await decryptToken(account.refresh_token, requireEnv('TOKEN_ENCRYPTION_KEY'), userId);
    await revokeToken(refresh);
  } catch (e) {
    console.warn('google token revoke failed', e);
  }
  // events of shared calendars came from Google: drop them with their calendar rows (never deleted in Google).
  // The primary calendar's events stay, as they always did.
  for (const cal of await ctx.store.listCalendars(userId)) {
    if (cal.calendar_id !== PRIMARY) await ctx.store.deleteCalendarEvents(userId, cal.calendar_id);
  }
  const cals = await admin.from('google_calendars').delete().eq('user_id', userId);
  if (cals.error) throw new HttpError(500, 'account_delete_failed', cals.error.message);
  const { error } = await admin.from('google_accounts').delete().eq('user_id', userId);
  if (error) throw new HttpError(500, 'account_delete_failed', error.message);
}
